using System;
using System.Collections.Generic;
using System.ComponentModel.DataAnnotations;
using System.Linq;
using NinjaTrader.Gui.Chart;
using NinjaTrader.NinjaScript.BarsTypes;
using SharpDX;
using SharpDX.Direct2D1;

namespace NinjaTrader.NinjaScript.Indicators
{
    internal sealed class AtasHvnStudy
    {
        internal sealed class Node
        {
            internal long Low, High, Peak, Ask, Bid, PocTick;
            internal bool IsPoc;
            internal int StartBar, ProfileEnd = -1, TouchBar = -1;
        }

        internal sealed class Histogram
        {
            internal int First, Last;
            internal long PocTick, Peak;
            internal KeyValuePair<long, long>[] Volume;
        }

        private readonly Dictionary<long, long> _volume = new Dictionary<long, long>();
        private readonly Dictionary<long, long> _ask = new Dictionary<long, long>();
        private readonly Dictionary<long, long> _bid = new Dictionary<long, long>();
        private readonly List<Node> _closed = new List<Node>();
        private readonly List<Histogram> _histograms = new List<Histogram>();
        private List<Node> _developing = new List<Node>();
        private bool _developingDirty;
        private DateTime _period;
        private int _start, _bar = -1;

        private readonly int _minutes, _minWidth, _gap, _smoothing, _grace, _history;
        private readonly double _seed, _drop;
        private readonly long _minPeak;

        internal AtasHvnStudy(int minutes, double seedPercent, double dropPercent, int minWidth,
            int gap, int smoothing, int grace, int history, long minPeak)
        {
            _minutes = minutes; _seed = seedPercent / 100.0; _drop = dropPercent / 100.0;
            _minWidth = minWidth; _gap = gap; _smoothing = smoothing;
            _grace = grace; _history = history; _minPeak = minPeak;
        }

        internal void AddBar(int bar, DateTime time, long lowTick, long[] ask, long[] bid)
        {
            if (bar <= _bar) return;
            DateTime period = PeriodStart(time);
            if (_bar >= 0 && period != _period)
            {
                _closed.AddRange(BuildNodes(_bar));
                var profile = BuildHistogram();
                if (profile != null) _histograms.Add(profile);
                _volume.Clear(); _ask.Clear(); _bid.Clear();
                _start = bar;
            }
            _period = period;
            _bar = bar;
            for (int i = 0; i < ask.Length; i++)
            {
                if (ask[i] + bid[i] <= 0) continue;
                long tick = lowTick + i;
                Add(_volume, tick, ask[i] + bid[i]);
                Add(_ask, tick, ask[i]);
                Add(_bid, tick, bid[i]);
            }
            foreach (var node in _closed)
                if (node.TouchBar < 0 && bar - node.ProfileEnd > _grace &&
                    lowTick <= node.High && lowTick + ask.Length - 1 >= node.Low)
                    node.TouchBar = bar;

            _closed.RemoveAll(node => (node.TouchBar >= 0 ? node.TouchBar : node.ProfileEnd) < bar - _history);
            _histograms.RemoveAll(profile => profile.Last < bar - _history);
            _developingDirty = true;
        }

        internal Node Nearest(long tick)
        {
            return _closed.Where(node => node.TouchBar < 0 || node.TouchBar == _bar)
                .OrderBy(node => Math.Max(0, Math.Max(node.Low - tick, tick - node.High)))
                .ThenByDescending(node => node.Peak).FirstOrDefault();
        }

        internal Node[] GetVisible(int first, int last, bool includeDeveloping)
        {
            if (includeDeveloping && _developingDirty)
            {
                _developing = BuildNodes(-1);
                _developingDirty = false;
            }
            IEnumerable<Node> nodes = includeDeveloping ? _closed.Concat(_developing) : _closed;
            return nodes.Where(node => node.StartBar <= last && (node.TouchBar < 0 || node.TouchBar >= first))
                .Select(node => new Node { Low = node.Low, High = node.High, Peak = node.Peak, Ask = node.Ask, Bid = node.Bid,
                    IsPoc = node.IsPoc, PocTick = node.PocTick, StartBar = node.StartBar, ProfileEnd = node.ProfileEnd, TouchBar = node.TouchBar }).ToArray();
        }

        internal Histogram[] GetHistograms(int first, int last, bool includeDeveloping)
        {
            var visible = _histograms.Where(h => h.First <= last && h.Last >= first).ToList();
            if (includeDeveloping && _start <= last && _bar >= first)
            {
                var profile = BuildHistogram();
                if (profile != null) visible.Add(profile);
            }
            return visible.ToArray();
        }

        private Histogram BuildHistogram()
        {
            if (_volume.Count == 0) return null;
            var poc = _volume.OrderByDescending(p => p.Value).ThenBy(p => p.Key).First();
            return new Histogram { First = _start, Last = _bar, Peak = poc.Value, PocTick = poc.Key, Volume = _volume.ToArray() };
        }

        private DateTime PeriodStart(DateTime time)
        {
            if (_minutes < 1440)
                return time.Date.AddMinutes((int)time.TimeOfDay.TotalMinutes / _minutes * _minutes);
            var monday = new DateTime(2000, 1, 3);
            return monday.AddMinutes(Math.Floor((time - monday).TotalMinutes / _minutes) * _minutes);
        }

        private List<Node> BuildNodes(int end)
        {
            var nodes = new List<Node>();
            if (_volume.Count == 0) return nodes;
            var poc = _volume.OrderByDescending(p => p.Value).ThenBy(p => p.Key).First();
            var shape = _volume.ToDictionary(p => p.Key, p => (double)p.Value);
            for (int pass = 0; pass < _smoothing; pass++)
            {
                var previous = shape;
                shape = previous.ToDictionary(p => p.Key, p =>
                {
                    previous.TryGetValue(p.Key - 1, out double lower);
                    previous.TryGetValue(p.Key + 1, out double upper);
                    return (p.Value + lower + upper) / (1 + (lower > 0 ? 1 : 0) + (upper > 0 ? 1 : 0));
                });
            }
            double seed = shape.Values.Max() * _seed;
            var peaks = shape.Where(p => p.Value >= seed &&
                (!shape.TryGetValue(p.Key - 1, out double lo) || lo <= p.Value) &&
                (!shape.TryGetValue(p.Key + 1, out double hi) || hi <= p.Value)).Select(p => p.Key).ToList();
            if (!peaks.Contains(poc.Key)) peaks.Add(poc.Key);
            foreach (long peak in peaks)
            {
                long bottom = peak, top = peak, volume = _volume[peak];
                double cutoff = volume * _drop;
                while (_volume.TryGetValue(bottom - 1, out long below) && below >= cutoff) bottom--;
                while (_volume.TryGetValue(top + 1, out long above) && above >= cutoff) top++;
                int missing = Math.Max(0, _minWidth - (int)(top - bottom + 1));
                bottom -= missing - missing / 2;
                top += missing / 2;
                nodes.Add(new Node { Low = bottom, High = top, Peak = volume, IsPoc = peak == poc.Key, PocTick = poc.Key,
                    StartBar = _start, ProfileEnd = end });
            }

            var merged = new List<Node>();
            foreach (var node in nodes.OrderBy(n => n.Low))
            {
                var last = merged.Count == 0 ? null : merged[merged.Count - 1];
                if (last != null && node.Low <= last.High + _gap)
                {
                    last.High = Math.Max(last.High, node.High);
                    last.Peak = Math.Max(last.Peak, node.Peak);
                    last.IsPoc |= node.IsPoc;
                }
                else merged.Add(node);
            }
            merged.RemoveAll(n => n.Peak < _minPeak);
            foreach (var n in merged)
                for (long price = n.Low; price <= n.High; price++)
                {
                    if (_ask.TryGetValue(price, out long a)) n.Ask += a;
                    if (_bid.TryGetValue(price, out long b)) n.Bid += b;
                }
            return merged;
        }

        private static void Add(Dictionary<long, long> map, long tick, long quantity)
        {
            map[tick] = (map.TryGetValue(tick, out long prior) ? prior : 0) + quantity;
        }
    }

    public class AtasHvnProfileNT8 : Indicator
    {
        private AtasHvnStudy _study;
        private readonly object _sync = new object();

        [Range(1, 10080)]
        [Display(Name = "Profile minutes", GroupName = "HVN", Order = 0)]
        public int ProfileMinutes { get; set; }

        [Range(1, 100)]
        [Display(Name = "Seed % of POC", GroupName = "HVN", Order = 1)]
        public double SeedPercent { get; set; }

        [Range(1, 100)]
        [Display(Name = "Peak drop-off %", GroupName = "HVN", Order = 2)]
        public double DropOffPercent { get; set; }

        [Range(1, 50)]
        [Display(Name = "Minimum ticks", GroupName = "HVN", Order = 3)]
        public int MinimumTicks { get; set; }

        [Range(0, 20)]
        [Display(Name = "Merge gap ticks", GroupName = "HVN", Order = 4)]
        public int GapTicks { get; set; }

        [Range(0, 10)]
        [Display(Name = "Smoothing passes", GroupName = "HVN", Order = 5)]
        public int SmoothingPasses { get; set; }

        [Range(0, 50)]
        [Display(Name = "Touch grace bars", GroupName = "HVN", Order = 6)]
        public int TouchGraceBars { get; set; }

        [Range(0, 100000000)]
        [Display(Name = "Minimum peak volume (0 = off)", GroupName = "HVN", Order = 7)]
        public int MinimumPeakVolume { get; set; }

        [Display(Name = "Show developing nodes", GroupName = "Display", Order = 0)]
        public bool ShowDeveloping { get; set; }

        [Display(Name = "Extend closed nodes until touch", GroupName = "Display", Order = 1)]
        public bool ExtendUntilTouch { get; set; }

        [Display(Name = "Show period histograms", GroupName = "Display", Order = 2)]
        public bool ShowHistograms { get; set; }

        [Display(Name = "Show peak and side labels", GroupName = "Display", Order = 3)]
        public bool ShowLabels { get; set; }

        protected override void OnStateChange()
        {
            if (State == State.SetDefaults)
            {
                Name = "AtasHvnProfileNT8";
                Description = "High-volume nodes from NinjaTrader Bid/Ask Volumetric bars. Uses closed-bar timestamps.";
                Calculate = Calculate.OnBarClose; IsOverlay = true; DisplayInDataBox = false;
                ProfileMinutes = 30; SeedPercent = 70; DropOffPercent = 80; MinimumTicks = 5;
                GapTicks = 3; TouchGraceBars = 5; ExtendUntilTouch = true; ShowDeveloping = true; ShowHistograms = true;
            }
            else if (State == State.DataLoaded)
                _study = new AtasHvnStudy(ProfileMinutes, SeedPercent, DropOffPercent, MinimumTicks,
                    GapTicks, SmoothingPasses, TouchGraceBars, 2500, MinimumPeakVolume);
            else if (State == State.Historical && ChartControl != null)
                SetZOrder(-1);
        }

        protected override void OnBarUpdate()
        {
            if (!AtasFootprintReader.TryRead(Bars.BarsSeries.BarsType as VolumetricBarsType, CurrentBar,
                    TickSize, Low[0], High[0], out long low, out long[] ask, out long[] bid)) return;
            lock (_sync) _study.AddBar(CurrentBar, Time[0], low, ask, bid);
        }

        protected override void OnRender(ChartControl chart, ChartScale scale)
        {
            if (_study == null || ChartBars == null || RenderTarget == null) return;
            AtasHvnStudy.Node[] nodes;
            AtasHvnStudy.Histogram[] profiles = null;
            lock (_sync)
            {
                nodes = _study.GetVisible(ChartBars.FromIndex, ChartBars.ToIndex, ShowDeveloping);
                if (ShowHistograms) profiles = _study.GetHistograms(ChartBars.FromIndex, ChartBars.ToIndex, ShowDeveloping);
            }
            using (var node = new SolidColorBrush(RenderTarget, new Color(106, 154, 232, 36)))
            using (var poc = new SolidColorBrush(RenderTarget, new Color(244, 181, 93, 51)))
            using (var edge = new SolidColorBrush(RenderTarget, new Color(141, 174, 222, 115)))
            using (var accent = new SolidColorBrush(RenderTarget, new Color(229, 179, 100, 178)))
            using (var font = new NinjaTrader.Gui.Tools.SimpleFont("Segoe UI", 9).ToDirectWriteTextFormat())
            {
                if (profiles != null)
                    foreach (var profile in profiles)
                    {
                        float left = profile.First < ChartBars.FromIndex ? (float)chart.CanvasLeft : chart.GetXByBarIndex(ChartBars, profile.First);
                        float end = chart.GetXByBarIndex(ChartBars, Math.Min(profile.Last, ChartBars.ToIndex));
                        float width = Math.Min(85f, Math.Max(0f, end - left) * 0.5f);
                        foreach (var row in profile.Volume)
                        {
                            double price = row.Key * TickSize;
                            if (price < scale.MinValue || price > scale.MaxValue) continue;
                            float y = scale.GetYByValue(price + TickSize * 0.5);
                            float h = scale.GetYByValue(price - TickSize * 0.5) - y;
                            RenderTarget.FillRectangle(new RectangleF(left, y, width * row.Value / profile.Peak, Math.Max(1f, h)),
                                row.Key == profile.PocTick ? poc : node);
                        }
                    }
                foreach (var n in nodes)
                {
                    int end = ExtendUntilTouch ? n.TouchBar : n.ProfileEnd;
                    if (end >= 0 && end < ChartBars.FromIndex) continue;
                    float x = n.StartBar < ChartBars.FromIndex ? (float)chart.CanvasLeft : chart.GetXByBarIndex(ChartBars, n.StartBar);
                    float right = end < 0 || end > ChartBars.ToIndex ? (float)chart.CanvasRight
                        : chart.GetXByBarIndex(ChartBars, end) + 3;
                    if (right <= x) continue;
                    float y = scale.GetYByValue((n.High + 0.5) * TickSize);
                    float h = scale.GetYByValue((n.Low - 0.5) * TickSize) - y;
                    var area = new RectangleF(x, y, right - x, Math.Max(1, h));
                    RenderTarget.FillRectangle(area, n.IsPoc ? poc : node);
                    RenderTarget.DrawRectangle(area, edge, n.IsPoc ? 1f : 0.65f);
                    if (n.IsPoc)
                    {
                        float py = scale.GetYByValue(n.PocTick * TickSize);
                        RenderTarget.DrawLine(new Vector2(x, py), new Vector2(right, py), accent, 0.8f);
                    }
                    if (ShowLabels && area.Width >= 65)
                    {
                        long total = n.Ask + n.Bid;
                        string share = total > 0 ? $" · {(double)n.Ask / total:P0} ask" : string.Empty;
                        RenderTarget.DrawText($"{n.Peak:N0}{share}", font, new RectangleF(x + 4, y, area.Width - 4, 14), edge, DrawTextOptions.Clip);
                    }
                }
            }
        }
    }

    internal static class AtasFootprintReader
    {
        internal static bool TryRead(VolumetricBarsType bars, int bar, double tickSize, double low, double high,
            out long lowTick, out long[] ask, out long[] bid)
        {
            lowTick = 0; ask = bid = null;
            if (bars == null || tickSize <= 0 || high < low) return false;
            lowTick = (long)Math.Round(low / tickSize);
            long highTick = (long)Math.Round(high / tickSize);
            int count = checked((int)(highTick - lowTick + 1));
            ask = new long[count]; bid = new long[count];
            for (int i = 0; i < count; i++)
            {
                double price = (lowTick + i) * tickSize;
                ask[i] = bars.Volumes[bar].GetAskVolumeForPrice(price);
                bid[i] = bars.Volumes[bar].GetBidVolumeForPrice(price);
            }
            return true;
        }
    }
}
