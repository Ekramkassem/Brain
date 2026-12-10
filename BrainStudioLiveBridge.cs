#region Using declarations
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.ComponentModel;
using System.ComponentModel.DataAnnotations;
using System.Globalization;
using System.IO;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using NinjaTrader.Cbi;
using NinjaTrader.Data;
using NinjaTrader.NinjaScript;
#endregion

namespace NinjaTrader.NinjaScript.Indicators
{
    /// <summary>
    /// Streams live Market Data (LastTrade + Bid/Ask BBO) and historical Volumetric/Range bars
    /// from NinjaTrader 8 directly to OrderFlow Brain Studio over localhost TCP (127.0.0.1:4191).
    /// Non-blocking: uses a background sender thread with auto-reconnect.
    /// </summary>
    public class BrainStudioLiveBridge : Indicator
    {
        private ConcurrentQueue<string> _queue;
        private CancellationTokenSource _cts;
        private Thread _senderThread;
        private string _helloLine;
        private double _tickSize = 0.25;
        private readonly List<string> _histSnapshot = new List<string>();
        private readonly object _histLock = new object();
        private bool _realtimeStarted;

        private struct DomEntry
        {
            public double Price;
            public long Volume;
        }
        private readonly List<DomEntry> _liveBids = new List<DomEntry>(512);
        private readonly List<DomEntry> _liveAsks = new List<DomEntry>(512);
        private readonly object _depthLock = new object();
        private int _depthDirty;
        private long _depthEvents;

        [NinjaScriptProperty]
        [Display(Name = "Host", GroupName = "Brain Studio Bridge", Order = 1)]
        public string Host { get; set; }

        [NinjaScriptProperty]
        [Range(1024, 65535)]
        [Display(Name = "Port", GroupName = "Brain Studio Bridge", Order = 2)]
        public int Port { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "Send Historical Bars", GroupName = "Brain Studio Bridge", Order = 3)]
        public bool SendHistoricalBars { get; set; }

        [NinjaScriptProperty]
        [Range(10, 10000)]
        [Display(Name = "Max Historical Bars", GroupName = "Brain Studio Bridge", Order = 4)]
        public int MaxHistoricalBars { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "Stream Level 2 Depth (DOM)", GroupName = "Brain Studio Bridge", Order = 5)]
        public bool StreamLevel2Depth { get; set; }

        [NinjaScriptProperty]
        [Range(20, 2500)]
        [Display(Name = "Max Depth Levels", GroupName = "Brain Studio Bridge", Order = 6)]
        public int MaxDepthLevels { get; set; }

        protected override void OnStateChange()
        {
            if (State == State.SetDefaults)
            {
                Description = "Streams live trades, BBO, optional Level 2 DOM, and historical Volumetric bars to OrderFlow Brain Studio.";
                Name = "BrainStudioLiveBridge";
                Calculate = Calculate.OnEachTick;
                IsOverlay = true;
                DisplayInDataBox = false;
                DrawOnPricePanel = false;
                IsSuspendedWhileInactive = false;

                Host = "127.0.0.1";
                Port = 4191;
                SendHistoricalBars = true;
                MaxHistoricalBars = 3000;
                StreamLevel2Depth = true;
                MaxDepthLevels = 2500;
            }
            else if (State == State.DataLoaded)
            {
                _queue = new ConcurrentQueue<string>();
                _cts = new CancellationTokenSource();
                _realtimeStarted = false;
                lock (_depthLock)
                {
                    _liveBids.Clear();
                    _liveAsks.Clear();
                    _depthEvents = 0;
                    _depthDirty = 0;
                }

                string sym = Instrument != null ? Instrument.FullName : "NQ";
                double ts = TickSize > 0 ? TickSize : 0.25;
                _tickSize = ts;
                _helloLine = "{\"type\":\"hello\",\"symbol\":\"" + EscapeJson(sym) + "\",\"tickSize\":" + ts.ToString("G", CultureInfo.InvariantCulture) + "}";

                _senderThread = new Thread(SenderLoop)
                {
                    Name = "BrainStudioLiveBridgeSender",
                    IsBackground = true
                };
                _senderThread.Start();
            }
            else if (State == State.Transition)
            {
                BuildHistoricalSnapshot();
                lock (_histLock)
                {
                    EnqueueSnapshotLocked();
                    _realtimeStarted = true;
                }
            }
            else if (State == State.Terminated)
            {
                try { _cts?.Cancel(); } catch { }
                try { _senderThread?.Join(500); } catch { }
                try { _cts?.Dispose(); } catch { }
                _cts = null;
                _senderThread = null;
            }
        }

        private string FormatBarJson(int i, NinjaTrader.NinjaScript.BarsTypes.VolumetricBarsType volType, double ts)
        {
            long ms = ToEpochMs(Bars.GetTime(i));
            double o = Bars.GetOpen(i);
            double h = Bars.GetHigh(i);
            double l = Bars.GetLow(i);
            double c = Bars.GetClose(i);
            long vol = Bars.GetVolume(i);
            long delta = 0;
            long trades = 1;
            long maxD = 0;
            long minD = 0;

            var fpSb = new StringBuilder();
            fpSb.Append('[');

            if (volType != null && volType.Volumes != null && i < volType.Volumes.Length && volType.Volumes[i] != null)
            {
                var bv = volType.Volumes[i];
                vol = bv.TotalVolume;
                delta = bv.BarDelta;
                trades = Math.Max(1, bv.Trades);
                maxD = Math.Max(0, delta);
                minD = Math.Min(0, delta);

                bool firstRow = true;
                for (double p = l; p <= h + ts * 0.1; p += ts)
                {
                    double rounded = Math.Round(p / ts) * ts;
                    long tv = bv.GetTotalVolumeForPrice(rounded);
                    if (tv <= 0) continue;
                    long av = bv.GetAskVolumeForPrice(rounded);
                    long bdv = bv.GetBidVolumeForPrice(rounded);
                    long uv = Math.Max(0, tv - av - bdv);
                    long tick = (long)Math.Round((rounded - l) / ts);
                    if (!firstRow) fpSb.Append(',');
                    firstRow = false;
                    fpSb.Append('[').Append(tick).Append(',').Append(bdv).Append(',').Append(uv).Append(',').Append(av).Append(']');
                }
            }
            fpSb.Append(']');

            return "{\"type\":\"histBar\",\"epochMs\":" + ms +
                   ",\"o\":" + o.ToString("G", CultureInfo.InvariantCulture) +
                   ",\"h\":" + h.ToString("G", CultureInfo.InvariantCulture) +
                   ",\"l\":" + l.ToString("G", CultureInfo.InvariantCulture) +
                   ",\"c\":" + c.ToString("G", CultureInfo.InvariantCulture) +
                   ",\"vol\":" + vol +
                   ",\"delta\":" + delta +
                   ",\"trades\":" + trades +
                   ",\"maxDelta\":" + maxD +
                   ",\"minDelta\":" + minD +
                   ",\"fp\":" + fpSb.ToString() + "}";
        }

        private void BuildHistoricalSnapshot()
        {
            var list = new List<string>();
            if (SendHistoricalBars && Bars != null && Bars.Count > 1)
            {
                int lastClosed = Bars.Count - 2; // Exclude currently forming bar
                int startIdx = Math.Max(0, lastClosed - MaxHistoricalBars + 1);
                var volType = Bars.BarsSeries.BarsType as NinjaTrader.NinjaScript.BarsTypes.VolumetricBarsType;
                double ts = TickSize > 0 ? TickSize : 0.25;

                for (int i = startIdx; i <= lastClosed; i++)
                    list.Add(FormatBarJson(i, volType, ts));
            }

            lock (_histLock)
            {
                _histSnapshot.Clear();
                _histSnapshot.AddRange(list);
            }
        }

        private void EnqueueSnapshotLocked()
        {
            if (_queue == null) return;
            // Clear any stale unsent messages before re-sending snapshot on connect/reconnect
            while (_queue.TryDequeue(out _)) { }
            if (!string.IsNullOrEmpty(_helloLine)) _queue.Enqueue(_helloLine);
            foreach (var line in _histSnapshot) _queue.Enqueue(line);
            _queue.Enqueue("{\"type\":\"histDone\"}");
            Interlocked.Exchange(ref _depthDirty, 1);
        }

        protected override void OnBarUpdate()
        {
            // Append only the newly closed bar in O(1) so reconnect snapshots stay current with zero UI lag
            if (State == State.Realtime && IsFirstTickOfBar && CurrentBar > 0 && SendHistoricalBars && Bars != null)
            {
                try
                {
                    var volType = Bars.BarsSeries.BarsType as NinjaTrader.NinjaScript.BarsTypes.VolumetricBarsType;
                    double ts = TickSize > 0 ? TickSize : 0.25;
                    string barLine = FormatBarJson(CurrentBar - 1, volType, ts);
                    lock (_histLock)
                    {
                        _histSnapshot.Add(barLine);
                        while (_histSnapshot.Count > MaxHistoricalBars) _histSnapshot.RemoveAt(0);
                    }
                }
                catch { }
            }
        }

        protected override void OnMarketData(MarketDataEventArgs e)
        {
            if (State != State.Realtime || !_realtimeStarted || _queue == null) return;

            long ms = e.Time > DateTime.MinValue ? ToEpochMs(e.Time) : DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            string json = null;

            if (e.MarketDataType == MarketDataType.Last)
            {
                json = "{\"type\":\"trade\",\"price\":" + e.Price.ToString("G", CultureInfo.InvariantCulture) +
                       ",\"size\":" + e.Volume +
                       ",\"bid\":" + e.Bid.ToString("G", CultureInfo.InvariantCulture) +
                       ",\"ask\":" + e.Ask.ToString("G", CultureInfo.InvariantCulture) +
                       ",\"epochMs\":" + ms + "}";
            }
            else if (e.MarketDataType == MarketDataType.Bid)
            {
                json = "{\"type\":\"bbo\",\"bid\":" + e.Price.ToString("G", CultureInfo.InvariantCulture) +
                       ",\"bidSize\":" + e.Volume +
                       ",\"epochMs\":" + ms + "}";
            }
            else if (e.MarketDataType == MarketDataType.Ask)
            {
                json = "{\"type\":\"bbo\",\"ask\":" + e.Price.ToString("G", CultureInfo.InvariantCulture) +
                       ",\"askSize\":" + e.Volume +
                       ",\"epochMs\":" + ms + "}";
            }

            if (json != null)
            {
                if (_queue.Count > 50000) _queue.TryDequeue(out _);
                _queue.Enqueue(json);
            }
        }

        protected override void OnMarketDepth(MarketDepthEventArgs e)
        {
            if (State != State.Realtime || !StreamLevel2Depth) return;
            int maxPos = Math.Max(20, MaxDepthLevels);
            if (e.Position < 0 || e.Position >= maxPos) return;

            lock (_depthLock)
            {
                List<DomEntry> ladder = e.MarketDataType == MarketDataType.Bid ? _liveBids :
                                        (e.MarketDataType == MarketDataType.Ask ? _liveAsks : null);
                if (ladder == null) return;

                if (e.Operation == Operation.Add)
                {
                    while (ladder.Count < e.Position) ladder.Add(new DomEntry());
                    var entry = new DomEntry { Price = e.Price, Volume = e.Volume };
                    if (e.Position == ladder.Count) ladder.Add(entry);
                    else ladder.Insert(e.Position, entry);
                }
                else if (e.Operation == Operation.Update)
                {
                    while (ladder.Count <= e.Position) ladder.Add(new DomEntry());
                    ladder[e.Position] = new DomEntry { Price = e.Price, Volume = e.Volume };
                }
                else if (e.Operation == Operation.Remove)
                {
                    if (e.Position < ladder.Count) ladder.RemoveAt(e.Position);
                }

                _depthEvents++;
                Interlocked.Exchange(ref _depthDirty, 1);
            }
        }

        private string BuildDepthBookJson()
        {
            double ts = _tickSize > 0 ? _tickSize : 0.25;
            var bidMap = new Dictionary<long, long>(512);
            var askMap = new Dictionary<long, long>(512);
            long events;

            lock (_depthLock)
            {
                events = _depthEvents;
                for (int i = 0; i < _liveBids.Count; i++)
                {
                    DomEntry d = _liveBids[i];
                    if (d.Price <= 0 || d.Volume <= 0) continue;
                    long tk = (long)Math.Round(d.Price / ts);
                    long prev;
                    bidMap.TryGetValue(tk, out prev);
                    bidMap[tk] = prev + d.Volume;
                }
                for (int i = 0; i < _liveAsks.Count; i++)
                {
                    DomEntry d = _liveAsks[i];
                    if (d.Price <= 0 || d.Volume <= 0) continue;
                    long tk = (long)Math.Round(d.Price / ts);
                    long prev;
                    askMap.TryGetValue(tk, out prev);
                    askMap[tk] = prev + d.Volume;
                }
            }

            var bidKeys = new List<long>(bidMap.Keys);
            bidKeys.Sort();
            bidKeys.Reverse();

            var askKeys = new List<long>(askMap.Keys);
            askKeys.Sort();

            var sb = new StringBuilder(Math.Max(256, (bidKeys.Count + askKeys.Count) * 18));
            sb.Append("{\"type\":\"depthBook\",\"events\":").Append(events).Append(",\"bids\":[");
            for (int i = 0; i < bidKeys.Count; i++)
            {
                long tk = bidKeys[i];
                if (i > 0) sb.Append(',');
                sb.Append('[').Append((tk * ts).ToString("G", CultureInfo.InvariantCulture)).Append(',').Append(bidMap[tk]).Append(']');
            }
            sb.Append("],\"asks\":[");
            for (int i = 0; i < askKeys.Count; i++)
            {
                long tk = askKeys[i];
                if (i > 0) sb.Append(',');
                sb.Append('[').Append((tk * ts).ToString("G", CultureInfo.InvariantCulture)).Append(',').Append(askMap[tk]).Append(']');
            }
            sb.Append("]}");
            return sb.ToString();
        }

        private void SenderLoop()
        {
            var token = _cts != null ? _cts.Token : CancellationToken.None;
            while (!token.IsCancellationRequested)
            {
                TcpClient client = null;
                try
                {
                    client = new TcpClient();
                    client.NoDelay = true;
                    var ar = client.BeginConnect(Host ?? "127.0.0.1", Port, null, null);
                    if (!ar.AsyncWaitHandle.WaitOne(2000))
                    {
                        client.Close();
                        Thread.Sleep(1500);
                        continue;
                    }
                    client.EndConnect(ar);

                    // If we reconnected after already entering Realtime, replay snapshot cleanly
                    lock (_histLock)
                    {
                        if (_realtimeStarted) EnqueueSnapshotLocked();
                    }

                    using (var stream = client.GetStream())
                    using (var writer = new StreamWriter(stream, new UTF8Encoding(false), 65536, leaveOpen: true))
                    {
                        int idle = 0;
                        DateTime lastDepthSent = DateTime.MinValue;
                        while (!token.IsCancellationRequested && client.Connected)
                        {
                            int sent = 0;
                            while (_queue != null && _queue.TryDequeue(out string line))
                            {
                                writer.WriteLine(line);
                                sent++;
                                if (sent >= 256) break;
                            }
                            if (StreamLevel2Depth && _realtimeStarted &&
                                (DateTime.UtcNow - lastDepthSent).TotalMilliseconds >= 100 &&
                                Interlocked.Exchange(ref _depthDirty, 0) == 1)
                            {
                                writer.WriteLine(BuildDepthBookJson());
                                lastDepthSent = DateTime.UtcNow;
                                sent++;
                            }
                            if (sent > 0)
                            {
                                writer.Flush();
                                idle = 0;
                            }
                            else
                            {
                                idle++;
                                if (idle % 200 == 0)
                                {
                                    // Lightweight socket health probe every ~3s
                                    if (client.Client.Poll(0, SelectMode.SelectRead) && client.Client.Available == 0) break;
                                }
                                Thread.Sleep(15);
                            }
                        }
                    }
                }
                catch
                {
                    // Auto-reconnect silently when OrderFlow Brain Studio restarts
                }
                finally
                {
                    try { client?.Close(); } catch { }
                }

                if (!token.IsCancellationRequested) Thread.Sleep(1500);
            }
        }

        private static long ToEpochMs(DateTime dt)
        {
            if (dt.Kind == DateTimeKind.Utc) return new DateTimeOffset(dt).ToUnixTimeMilliseconds();
            try
            {
                var tz = NinjaTrader.Core.Globals.GeneralOptions != null
                    ? NinjaTrader.Core.Globals.GeneralOptions.TimeZoneInfo
                    : TimeZoneInfo.Local;
                var utc = TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(dt, DateTimeKind.Unspecified), tz);
                return new DateTimeOffset(utc, TimeSpan.Zero).ToUnixTimeMilliseconds();
            }
            catch
            {
                return DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            }
        }

        private static string EscapeJson(string s)
        {
            if (string.IsNullOrEmpty(s)) return string.Empty;
            return s.Replace("\\", "\\\\").Replace("\"", "\\\"");
        }
    }
}
