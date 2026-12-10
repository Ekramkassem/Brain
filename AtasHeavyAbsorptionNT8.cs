using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.ComponentModel.DataAnnotations;
using System.Linq;
using System.Xml.Serialization;
using NinjaTrader.Gui.Chart;
using NinjaTrader.NinjaScript.BarsTypes;
using SharpDX;
using SharpDX.Direct2D1;

namespace NinjaTrader.NinjaScript.Indicators
{
    internal sealed class AtasHeavyAbsorptionStudy
    {
        internal struct Result
        {
            internal long UpperAsk, LowerBid, UpperTick, LowerTick;
            internal double Threshold;
        }

        private struct Moments
        {
            internal int Count;
            internal double Sum, Squares;

            internal void Add(long amount)
            {
                if (amount <= 0) return;
                Count++; Sum += amount; Squares += (double)amount * amount;
            }
        }

        private readonly Queue<Moments> _bars = new Queue<Moments>();
        private readonly int _length;
        private readonly double _multiplier;
        private readonly long _minimum;
        private readonly bool _wickOnly;
        private int _count, _bar = -1;
        private double _sum, _squares;
        private Result _last;

        internal AtasHeavyAbsorptionStudy(int length, double multiplier, long minimum, bool wickOnly)
        {
            _length = length; _multiplier = multiplier; _minimum = minimum; _wickOnly = wickOnly;
        }

        internal Result AddBar(int bar, long lowTick, long bodyBottomTick, long bodyTopTick, long[] ask, long[] bid)
        {
            if (bar <= _bar) return _last;
            _bar = bar;
            var sample = new Moments();
            for (int i = 0; i < ask.Length; i++) { sample.Add(ask[i]); sample.Add(bid[i]); }
            _bars.Enqueue(sample);
            _count += sample.Count; _sum += sample.Sum; _squares += sample.Squares;
            if (_bars.Count > _length)
            {
                var expired = _bars.Dequeue();
                _count -= expired.Count; _sum -= expired.Sum; _squares -= expired.Squares;
            }

            _last = default;
            if (bar < _length || _count < 2) return _last;
            double mean = _sum / _count;
            _last.Threshold = mean + _multiplier * Math.Sqrt(Math.Max(0, _squares / _count - mean * mean));
            long peakAsk = 0, peakBid = 0;
            for (int i = 0; i < ask.Length; i++)
            {
                long tick = lowTick + i;
                if (ask[i] >= _last.Threshold && (!_wickOnly || tick > bodyTopTick))
                {
                    _last.UpperAsk += ask[i];
                    if (ask[i] > peakAsk) { peakAsk = ask[i]; _last.UpperTick = tick; }
                }
                if (bid[i] >= _last.Threshold && (!_wickOnly || tick < bodyBottomTick))
                {
                    _last.LowerBid += bid[i];
                    if (bid[i] > peakBid) { peakBid = bid[i]; _last.LowerTick = tick; }
                }
            }
            if (_last.UpperAsk < _minimum) _last.UpperAsk = 0;
            if (_last.LowerBid < _minimum) _last.LowerBid = 0;
            return _last;
        }
    }

    public class AtasHeavyAbsorptionNT8 : Indicator
    {
        private AtasHeavyAbsorptionStudy _study;
        private Series<double> _upper, _lower;
        private readonly object _sync = new object();
        private readonly Dictionary<int, AtasHeavyAbsorptionStudy.Result> _hits = new Dictionary<int, AtasHeavyAbsorptionStudy.Result>();

        [Range(10, 5000)]
        [Display(Name = "Lookback bars", GroupName = "Absorption", Order = 0)]
        public int Lookback { get; set; }

        [Range(0.5, 20)]
        [Display(Name = "Standard deviations", GroupName = "Absorption", Order = 1)]
        public double StandardDeviations { get; set; }

        [Range(0, 1000000000)]
        [Display(Name = "Minimum marked volume (0 = off)", GroupName = "Absorption", Order = 2)]
        public int MinimumVolume { get; set; }

        [Display(Name = "Wicks only", GroupName = "Absorption", Order = 3)]
        public bool WicksOnly { get; set; }

        [Browsable(false), XmlIgnore]
        public Series<double> UpperAskVolume { get { Update(); return _upper; } }

        [Browsable(false), XmlIgnore]
        public Series<double> LowerBidVolume { get { Update(); return _lower; } }

        protected override void OnStateChange()
        {
            if (State == State.SetDefaults)
            {
                Name = "AtasHeavyAbsorptionNT8";
                Description = "Unusually large executed Bid/Ask volume at candle tails on Volumetric bars.";
                Calculate = Calculate.OnBarClose; IsOverlay = true; DisplayInDataBox = false;
                Lookback = 100; StandardDeviations = 2; WicksOnly = true;
            }
            else if (State == State.DataLoaded)
            {
                _study = new AtasHeavyAbsorptionStudy(Lookback, StandardDeviations, MinimumVolume, WicksOnly);
                _upper = new Series<double>(this, MaximumBarsLookBack.Infinite);
                _lower = new Series<double>(this, MaximumBarsLookBack.Infinite);
            }
        }

        protected override void OnBarUpdate()
        {
            if (!AtasFootprintReader.TryRead(Bars.BarsSeries.BarsType as VolumetricBarsType, CurrentBar,
                    TickSize, Low[0], High[0], out long low, out long[] ask, out long[] bid)) return;
            var result = _study.AddBar(CurrentBar, low, (long)Math.Round(Math.Min(Open[0], Close[0]) / TickSize),
                (long)Math.Round(Math.Max(Open[0], Close[0]) / TickSize), ask, bid);
            _upper[0] = result.UpperAsk; _lower[0] = result.LowerBid;
            lock (_sync)
            {
                if (result.UpperAsk > 0 || result.LowerBid > 0) _hits[CurrentBar] = result;
                _hits.Remove(CurrentBar - 2500);
            }
        }

        protected override void OnRender(ChartControl chart, ChartScale scale)
        {
            if (RenderTarget == null || ChartBars == null) return;
            KeyValuePair<int, AtasHeavyAbsorptionStudy.Result>[] visible;
            lock (_sync) visible = _hits.Where(h => h.Key >= ChartBars.FromIndex && h.Key <= ChartBars.ToIndex).ToArray();
            using (var upper = new SolidColorBrush(RenderTarget, new Color(247, 153, 113, 220)))
            using (var lower = new SolidColorBrush(RenderTarget, new Color(95, 213, 193, 220)))
            using (var fill = new SolidColorBrush(RenderTarget, new Color(21, 28, 41, 210)))
            using (var format = new NinjaTrader.Gui.Tools.SimpleFont("Segoe UI", 9).ToDirectWriteTextFormat())
            {
                foreach (var hit in visible)
                {
                    float x = chart.GetXByBarIndex(ChartBars, hit.Key);
                    DrawBubble(hit.Value.UpperAsk, hit.Value.UpperTick, x, scale, upper, fill, format);
                    DrawBubble(hit.Value.LowerBid, hit.Value.LowerTick, x, scale, lower, fill, format);
                }
            }
        }

        private void DrawBubble(long size, long tick, float x, ChartScale scale, SolidColorBrush outline,
            SolidColorBrush fill, SharpDX.DirectWrite.TextFormat format)
        {
            if (size <= 0) return;
            float y = scale.GetYByValue(tick * TickSize);
            float radius = (float)Math.Max(4, Math.Min(12, Math.Sqrt(size) * 0.5));
            var shape = new Ellipse(new Vector2(x, y), radius, radius);
            RenderTarget.FillEllipse(shape, fill);
            RenderTarget.DrawEllipse(shape, outline, 1.2f);
            RenderTarget.DrawText(size.ToString(), format, new RectangleF(x + radius + 2f, y - 6f, 46f, 13f), outline);
        }
    }
}
