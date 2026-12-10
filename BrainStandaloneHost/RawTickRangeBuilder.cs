using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using NinjaTrader.Data;
using NinjaTrader.NinjaScript.BarsTypes;

namespace BrainStandaloneHost
{
    internal sealed class BuiltBar
    {
        public string SessionDate;
        public long EpochMs;
        public DateTime ChartTime;
        public double Open, High, Low, Close;
        public long Volume, Delta, Trades, MaxDelta, MinDelta;
        public long[][] Footprint;
        public long FirstTickSeq, LastTickSeq;
        public int TickCount;
    }

    internal struct RawTickRecord
    {
        public long Seq;
        public DateTime ChartTime;
        public MarketDataType Type;
        public double Price, Bid, Ask;
        public long Volume;
        public int Side;
        public bool Synthetic;
    }

    internal sealed class QuoteCoverage
    {
        public long MinMs = long.MaxValue;
        public long MaxMs = long.MinValue;
        public long BidEvents, AskEvents;
        public long BidMin = long.MaxValue, AskMin = long.MaxValue;
        public long BidMax = long.MinValue, AskMax = long.MinValue;
        public bool Complete => BidEvents > 0 && AskEvents > 0 && MinMs <= MaxMs;
    }

    internal static class RawTickRangeBuilder
    {
        private static readonly TimeZoneInfo CairoZone = TimeZoneInfo.FindSystemTimeZoneById("Egypt Standard Time");
        private const double TickSize = 0.25;
        private const int RangeTicks = 40;

        private static long ToTick(double price) => (long)Math.Round(price / TickSize, MidpointRounding.AwayFromZero);

        public static DateTime ToChartTime(long epochMs)
        {
            var utc = DateTimeOffset.FromUnixTimeMilliseconds(epochMs).UtcDateTime;
            return DateTime.SpecifyKind(TimeZoneInfo.ConvertTimeFromUtc(utc, CairoZone), DateTimeKind.Unspecified);
        }

        private static string SessionDateOf(long epochMs)
        {
            // UTC 23:00 starts next CME session (18:00 EST)
            var dt = DateTimeOffset.FromUnixTimeMilliseconds(epochMs + 3600000L).UtcDateTime;
            return dt.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        }

        private static bool TryParseStamp(ReadOnlySpan<char> stamp, out long epochMs)
        {
            epochMs = 0;
            if (stamp.Length < 19) return false;
            int y = ParseInt(stamp.Slice(0, 4));
            int m = ParseInt(stamp.Slice(4, 2));
            int d = ParseInt(stamp.Slice(6, 2));
            int hh = ParseInt(stamp.Slice(9, 2));
            int mm = ParseInt(stamp.Slice(11, 2));
            int ss = ParseInt(stamp.Slice(13, 2));
            int ms = ParseInt(stamp.Slice(16, 3));
            var dto = new DateTimeOffset(y, m, d, hh, mm, ss, ms, TimeSpan.Zero);
            epochMs = dto.ToUnixTimeMilliseconds();
            return true;
        }

        private static int ParseInt(ReadOnlySpan<char> s)
        {
            int v = 0;
            for (int i = 0; i < s.Length; i++) v = v * 10 + (s[i] - '0');
            return v;
        }

        private static double ParsePrice(ReadOnlySpan<char> s)
            => s.Length == 0 ? 0 : double.Parse(s, NumberStyles.Float, CultureInfo.InvariantCulture);

        private static long ParseVolume(ReadOnlySpan<char> s)
            => s.Length == 0 ? 1 : long.Parse(s, NumberStyles.Integer, CultureInfo.InvariantCulture);

        // Line format for all three exports: "yyyyMMdd HHmmssfff;price;bid;ask;volume".
        // Bid/Ask files leave bid/ask empty; Last carries its embedded BBO which is only used
        // when no separate quote stream is supplied.
        private static bool TryParseLine(string line, out long epochMs,
            out double price, out double bid, out double ask, out long volume)
        {
            epochMs = 0; price = 0; bid = 0; ask = 0; volume = 0;
            var span = line.AsSpan();
            if (span.Length > 0 && span[0] == '\uFEFF') span = span.Slice(1);
            int s1 = span.IndexOf(';');
            if (s1 < 19) return false;
            if (!TryParseStamp(span.Slice(0, s1), out epochMs)) return false;
            var rest = span.Slice(s1 + 1);
            int s2 = rest.IndexOf(';');
            if (s2 < 1) return false;
            int s3 = rest.Slice(s2 + 1).IndexOf(';') + s2 + 1;
            int s4 = rest.Slice(s3 + 1).IndexOf(';') + s3 + 1;
            price = ParsePrice(rest.Slice(0, s2));
            bid = s3 > s2 + 1 ? ParsePrice(rest.Slice(s2 + 1, s3 - s2 - 1)) : 0;
            ask = s4 > s3 + 1 ? ParsePrice(rest.Slice(s3 + 1, s4 - s3 - 1)) : 0;
            volume = ParseVolume(rest.Slice(s4 + 1));
            return true;
        }

        private sealed class TickSource : IDisposable
        {
            private readonly StreamReader _reader;
            public readonly MarketDataType Type;
            public long EpochMs;
            public double Price, Bid, Ask;
            public long Volume;
            public bool Done;

            public TickSource(MarketDataType type, string path)
            {
                Type = type;
                _reader = new StreamReader(path);
                ReadNext();
            }

            public void ReadNext()
            {
                string line;
                while ((line = _reader.ReadLine()) != null)
                {
                    if (!TryParseLine(line, out EpochMs, out Price, out Bid, out Ask, out Volume)) continue;
                    return;
                }
                Done = true;
            }

            public void Dispose() => _reader.Dispose();
        }

        private sealed class FormingBar
        {
            public long Open, High, Low, Close;
            public long Volume, Delta, Trades, MaxDelta, MinDelta;
            public long TimeMs, FirstSeq, LastSeq;
            public int TickCount;
            public readonly Dictionary<long, long[]> Levels = new Dictionary<long, long[]>(); // [bid, unclass, ask]

            public FormingBar(long openTick, long timeMs, long seq)
            {
                Open = High = Low = Close = openTick;
                TimeMs = timeMs;
                FirstSeq = LastSeq = seq;
            }

            public void Extend(long priceTick, long timeMs, long seq)
            {
                if (priceTick > High) High = priceTick;
                if (priceTick < Low) Low = priceTick;
                Close = priceTick;
                TimeMs = timeMs;
                LastSeq = seq;
            }
        }

        private static void ScanQuoteFile(string path, bool isBid, Dictionary<string, QuoteCoverage> coverage)
        {
            using var reader = new StreamReader(path);
            string line;
            while ((line = reader.ReadLine()) != null)
            {
                if (line.Length < 19) continue;
                if (!TryParseStamp(line.AsSpan(), out long epochMs)) continue;
                string sd = SessionDateOf(epochMs);
                if (!coverage.TryGetValue(sd, out var cov))
                {
                    cov = new QuoteCoverage();
                    coverage[sd] = cov;
                }
                if (epochMs < cov.MinMs) cov.MinMs = epochMs;
                if (epochMs > cov.MaxMs) cov.MaxMs = epochMs;
                if (isBid) { cov.BidEvents++; cov.BidMin = Math.Min(cov.BidMin, epochMs); cov.BidMax = Math.Max(cov.BidMax, epochMs); }
                else { cov.AskEvents++; cov.AskMin = Math.Min(cov.AskMin, epochMs); cov.AskMax = Math.Max(cov.AskMax, epochMs); }
            }
        }

        /// <summary>
        /// Replays the three NinjaTrader exports as separate events in timestamp order
        /// (ties: Bid, then Ask, then Last, matching the chart's event cycle) and builds
        /// 40 Range Volumetric bars from the Last stream. RealtimeTicks holds every raw
        /// Bid/Ask/Last event of the realtime window so the host can call OnMarketData
        /// for each one. Separate Bid/Ask exports are authoritative inside the window
        /// they actually cover; outside it the BBO embedded in Last is replayed as
        /// synthetic Bid/Ask events so the engine sees a continuous book. When bid/ask
        /// files are omitted the embedded BBO is always used.
        /// </summary>
        public static (List<BuiltBar> Bars, List<RawTickRecord> RealtimeTicks,
            Dictionary<string, QuoteCoverage> Coverage, long EventCount) BuildFromTickFiles(
            string lastFile, string bidFile, string askFile,
            string startDateInclusive, string endDateInclusive, string realtimeFromDate)
        {
            var bars = new List<BuiltBar>(16384);
            var rtTicks = new List<RawTickRecord>(262144);
            var coverage = new Dictionary<string, QuoteCoverage>(StringComparer.Ordinal);

            if (!string.IsNullOrEmpty(bidFile)) ScanQuoteFile(bidFile, true, coverage);
            if (!string.IsNullOrEmpty(askFile)) ScanQuoteFile(askFile, false, coverage);

            FormingBar current = null;
            string currentSession = null;
            long seq = 0;
            double streamedBid = 0, streamedAsk = 0;
            long synthBidTick = long.MinValue, synthAskTick = long.MinValue;
            int side = 0;

            void CloseCurrent()
            {
                if (current == null) return;
                var keys = new List<long>(current.Levels.Keys);
                keys.Sort();
                var fp = new long[keys.Count][];
                for (int i = 0; i < keys.Count; i++)
                {
                    var lv = current.Levels[keys[i]];
                    fp[i] = new[] { keys[i] - current.Low, lv[0], lv[1], lv[2] };
                }
                bars.Add(new BuiltBar
                {
                    SessionDate = currentSession,
                    EpochMs = current.TimeMs,
                    ChartTime = ToChartTime(current.TimeMs),
                    Open = current.Open * TickSize,
                    High = current.High * TickSize,
                    Low = current.Low * TickSize,
                    Close = current.Close * TickSize,
                    Volume = current.Volume,
                    Delta = current.Delta,
                    Trades = current.Trades,
                    MaxDelta = current.MaxDelta,
                    MinDelta = current.MinDelta,
                    Footprint = fp,
                    FirstTickSeq = current.FirstSeq,
                    LastTickSeq = current.LastSeq,
                    TickCount = current.TickCount
                });
                current = null;
            }

            using var last = new TickSource(MarketDataType.Last, lastFile);
            using var bid = string.IsNullOrEmpty(bidFile) ? null : new TickSource(MarketDataType.Bid, bidFile);
            using var ask = string.IsNullOrEmpty(askFile) ? null : new TickSource(MarketDataType.Ask, askFile);

            while (!last.Done)
            {
                long timeMs = last.EpochMs;

                // Consume every quote event up to the trade timestamp in true order:
                // Bid before Ask on equal stamps, both before the Last event.
                while (true)
                {
                    TickSource next = null;
                    if (bid != null && !bid.Done && bid.EpochMs <= timeMs) next = bid;
                    if (ask != null && !ask.Done && ask.EpochMs <= timeMs && (next == null || ask.EpochMs < next.EpochMs)) next = ask;
                    if (next == null) break;
                    seq++;
                    if (next.Type == MarketDataType.Bid)
                    {
                        streamedBid = next.Price;
                        if (string.CompareOrdinal(SessionDateOf(next.EpochMs), realtimeFromDate) >= 0)
                            rtTicks.Add(new RawTickRecord { Seq = seq, ChartTime = ToChartTime(next.EpochMs), Type = MarketDataType.Bid, Price = next.Price });
                    }
                    else
                    {
                        streamedAsk = next.Price;
                        if (string.CompareOrdinal(SessionDateOf(next.EpochMs), realtimeFromDate) >= 0)
                            rtTicks.Add(new RawTickRecord { Seq = seq, ChartTime = ToChartTime(next.EpochMs), Type = MarketDataType.Ask, Price = next.Price });
                    }
                    next.ReadNext();
                }

                string sd = SessionDateOf(timeMs);
                if (string.CompareOrdinal(sd, endDateInclusive) > 0) break;
                if (string.CompareOrdinal(sd, startDateInclusive) < 0) { last.ReadNext(); continue; }

                // Separate Bid/Ask exports are authoritative only inside the window they
                // actually cover. Outside that window (session open before the export starts,
                // or the tail after its last quote) the BBO embedded in Last is used instead.
                bool covered = coverage.TryGetValue(sd, out var cov) && cov.Complete
                    && timeMs >= Math.Max(cov.BidMin, cov.AskMin) && timeMs <= Math.Min(cov.BidMax, cov.AskMax);
                if (covered)
                    synthBidTick = synthAskTick = long.MinValue;

                // Prefer the BBO stamped directly on the Last trade (captured at trade execution time
                // in NinjaTrader without same-millisecond quote tie reordering), falling back to the
                // separate Bid/Ask streams only when embedded BBO is absent or invalid.
                bool hasEmbeddedBbo = last.Ask > last.Bid && last.Bid > 0;
                double bidPx = hasEmbeddedBbo ? last.Bid : (covered && streamedBid > 0 ? streamedBid : last.Bid);
                double askPx = hasEmbeddedBbo ? last.Ask : (covered && streamedAsk > 0 ? streamedAsk : last.Ask);
                long pTick = ToTick(last.Price);
                long bTick = ToTick(bidPx);
                long aTick = ToTick(askPx);
                if (aTick > bTick && bTick > 0)
                {
                    if (pTick >= aTick) side = 1;
                    else if (pTick <= bTick) side = -1;
                }

                // Replay the embedded book outside separate-quote coverage so the engine's
                // OnMarketData Bid/Ask state stays continuous instead of using a stale or
                // zero BBO. Emitted before the trade so the trade is classified against it.
                if (string.CompareOrdinal(sd, realtimeFromDate) >= 0 && !covered
                    && last.Bid > 0 && last.Ask > last.Bid)
                {
                    long synthBid = ToTick(last.Bid), synthAsk = ToTick(last.Ask);
                    if (synthBid != synthBidTick)
                    {
                        seq++;
                        rtTicks.Add(new RawTickRecord
                        {
                            Seq = seq, ChartTime = ToChartTime(timeMs), Type = MarketDataType.Bid,
                            Price = last.Bid, Synthetic = true
                        });
                        synthBidTick = synthBid;
                    }
                    if (synthAsk != synthAskTick)
                    {
                        seq++;
                        rtTicks.Add(new RawTickRecord
                        {
                            Seq = seq, ChartTime = ToChartTime(timeMs), Type = MarketDataType.Ask,
                            Price = last.Ask, Synthetic = true
                        });
                        synthAskTick = synthAsk;
                    }
                }

                seq++;
                if (string.CompareOrdinal(sd, realtimeFromDate) >= 0)
                    rtTicks.Add(new RawTickRecord
                    {
                        Seq = seq, ChartTime = ToChartTime(timeMs), Type = MarketDataType.Last,
                        Price = last.Price, Bid = bidPx, Ask = askPx, Volume = last.Volume, Side = side
                    });

                if (currentSession != null && sd != currentSession)
                {
                    CloseCurrent();
                    // No quote event survives into a session that has no quote export.
                    streamedBid = 0;
                    streamedAsk = 0;
                    synthBidTick = synthAskTick = long.MinValue;
                }
                currentSession = sd;

                if (current != null && Math.Max(current.High, pTick) - Math.Min(current.Low, pTick) > RangeTicks)
                {
                    int dir = pTick > current.High ? 1 : -1;
                    long boundary = dir > 0 ? current.Low + RangeTicks : current.High - RangeTicks;
                    if (current.Close != boundary) current.Extend(boundary, timeMs, seq);
                    CloseCurrent();
                    while ((pTick - boundary) * dir > 0)
                    {
                        long openT = boundary + dir;
                        long closeT = openT + dir * Math.Min(RangeTicks, (pTick - openT) * dir);
                        current = new FormingBar(openT, timeMs, seq);
                        current.Extend(closeT, timeMs, seq);
                        boundary = closeT;
                        if (closeT != pTick) CloseCurrent();
                    }
                }

                if (current == null) current = new FormingBar(pTick, timeMs, seq);
                current.Extend(pTick, timeMs, seq);
                current.Volume += last.Volume;
                current.Trades++;
                current.TickCount++;
                current.Delta += last.Volume * side;
                if (current.Delta > current.MaxDelta) current.MaxDelta = current.Delta;
                if (current.Delta < current.MinDelta) current.MinDelta = current.Delta;
                if (!current.Levels.TryGetValue(pTick, out var lv))
                {
                    lv = new long[3];
                    current.Levels[pTick] = lv;
                }
                lv[side + 1] += last.Volume;

                last.ReadNext();
            }
            CloseCurrent();
            return (bars, rtTicks, coverage, seq);
        }
    }
}
