using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Globalization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Threading;
using SharpDX.Direct2D1;
using SharpDX.DirectWrite;
using Brush = System.Windows.Media.Brush;
using SolidColorBrush = System.Windows.Media.SolidColorBrush;
using TextAlignment = System.Windows.TextAlignment;

namespace NinjaTrader.Core
{
    public sealed class GeneralOptionsData
    {
        public TimeZoneInfo TimeZoneInfo { get; set; } = TimeZoneInfo.FindSystemTimeZoneById("Egypt Standard Time");
    }

    public static class Globals
    {
        public static string InstallDir { get; set; } = AppContext.BaseDirectory;
        public static string UserDataDir { get; set; } = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "BrainStandaloneUserData");
        public static GeneralOptionsData GeneralOptions { get; } = new GeneralOptionsData();
    }
}

namespace NinjaTrader.Cbi
{
    public enum Priority { Low, Medium, High }
    public enum ConnectionStatus { Disconnected, Connecting, Connected, ConnectionLost }

    public sealed class ConnectionStatusEventArgs : EventArgs
    {
        public ConnectionStatus Status { get; set; }
        public ConnectionStatus PriceStatus { get; set; }
    }

    public sealed class Connection
    {
        public static Connection PlaybackConnection { get; set; }
    }

    public sealed class MasterInstrument
    {
        public string Name { get; set; } = "NQ";
        public double TickSize { get; set; } = 0.25;
        public double RoundToTickSize(double price)
        {
            if (TickSize <= 0) return price;
            return Math.Round(price / TickSize, MidpointRounding.AwayFromZero) * TickSize;
        }
    }

    public sealed class Instrument
    {
        public string FullName { get; set; } = "NQ 12-26";
        public MasterInstrument MasterInstrument { get; } = new MasterInstrument();
    }
}

namespace NinjaTrader.Data
{
    public enum BarsPeriodType { Tick, Volume, Range, Second, Minute, Day, Week, Month, Year, Volumetric }
    public enum MarketDataType { Ask, Bid, Last, DailyHigh, DailyLow, DailyVolume, Settlement, Opening, Unknown }
    public enum Operation { Add, Update, Remove }

    public sealed class BarsPeriod
    {
        public BarsPeriodType BarsPeriodType { get; set; } = BarsPeriodType.Volumetric;
        public BarsPeriodType BaseBarsPeriodType { get; set; } = BarsPeriodType.Range;
        public int BaseBarsPeriodValue { get; set; } = 40;
        public int Value { get; set; } = 40;
        public override string ToString() => $"{BaseBarsPeriodValue} {BaseBarsPeriodType} Volumetric";
    }

    public sealed class TradingHours
    {
        public string Name { get; set; } = "CME US Index Futures ETH";
    }

    public class BarsType { }

    public sealed class BarsSeries
    {
        public BarsType BarsType { get; set; }
    }

    public sealed class MarketDataEventArgs : EventArgs
    {
        public MarketDataType MarketDataType { get; set; }
        public double Price { get; set; }
        public double Bid { get; set; }
        public double Ask { get; set; }
        public long Volume { get; set; }
        public DateTime Time { get; set; }
    }

    public sealed class MarketDepthEventArgs : EventArgs
    {
        public MarketDataType MarketDataType { get; set; }
        public Operation Operation { get; set; }
        public int Position { get; set; }
        public double Price { get; set; }
        public long Volume { get; set; }
        public DateTime Time { get; set; }
    }

    public sealed class Bars
    {
        public BarsSeries BarsSeries { get; } = new BarsSeries();
        public TradingHours TradingHours { get; } = new TradingHours();
        public int Count { get; set; }
        public int FromIndex { get; set; }
        public int ToIndex { get; set; }
        public bool IsFirstBarOfSession { get; set; }
        public bool IsFirstBarOfSessionByIndex(int index) => index == 0;
        public int GetBarIdxByX(NinjaTrader.Gui.Chart.ChartControl chart, float x) =>
            chart != null ? chart.GetBarIdxByX(x) : 0;
    }

    public sealed class SessionIterator
    {
        private readonly Bars _bars;
        private static readonly TimeZoneInfo NyZone = TimeZoneInfo.FindSystemTimeZoneById("Eastern Standard Time");
        public DateTime ActualSessionBegin { get; private set; }

        public SessionIterator(Bars bars)
        {
            _bars = bars;
        }

        public bool GetNextSession(DateTime timeLocal, bool includesEndTimeStamp)
        {
            if (timeLocal == DateTime.MinValue) return false;
            var chartZone = NinjaTrader.Core.Globals.GeneralOptions.TimeZoneInfo;
            var local = DateTime.SpecifyKind(timeLocal, DateTimeKind.Unspecified);
            var ny = TimeZoneInfo.ConvertTime(local, chartZone, NyZone);
            // CME Equity Index Futures ETH: 18:00 NY to 17:00 NY next day (Sunday 18:00 opens Monday session)
            DateTime sessionOpenNy;
            if (ny.TimeOfDay >= TimeSpan.FromHours(18))
                sessionOpenNy = ny.Date.AddHours(18);
            else
                sessionOpenNy = ny.Date.AddDays(-1).AddHours(18);
            if (sessionOpenNy.DayOfWeek == DayOfWeek.Friday || sessionOpenNy.DayOfWeek == DayOfWeek.Saturday)
            {
                int daysToSun = ((int)DayOfWeek.Sunday - (int)sessionOpenNy.DayOfWeek + 7) % 7;
                sessionOpenNy = sessionOpenNy.Date.AddDays(daysToSun).AddHours(18);
            }
            ActualSessionBegin = TimeZoneInfo.ConvertTime(DateTime.SpecifyKind(sessionOpenNy, DateTimeKind.Unspecified), NyZone, chartZone);
            return true;
        }
    }
}

namespace NinjaTrader.NinjaScript.BarsTypes
{
    public sealed class VolumetricBarVolumes
    {
        private readonly long[] _bid;
        private readonly long[] _ask;
        private readonly long[] _unclassified;
        private readonly long _lowTick;
        private readonly double _tickSize;

        public VolumetricBarVolumes(double low, double high, long totalVolume, long trades, long barDelta,
            long maxSeenDelta, long minSeenDelta, double tickSize, long[][] levels)
        {
            Low = low;
            High = high;
            TotalVolume = totalVolume;
            Trades = trades;
            BarDelta = barDelta;
            MaxSeenDelta = maxSeenDelta;
            MinSeenDelta = minSeenDelta;
            _tickSize = tickSize;
            _lowTick = ToTick(low);
            int count = checked((int)(ToTick(high) - _lowTick + 1));
            _bid = new long[count];
            _ask = new long[count];
            _unclassified = new long[count];
            if (levels != null)
            {
                foreach (var lvl in levels)
                {
                    if (lvl == null || lvl.Length < 4) continue;
                    long raw = lvl[0];
                    int offset = (raw >= 0 && raw < count) ? (int)raw : checked((int)(raw - _lowTick));
                    if (offset >= 0 && offset < count)
                    {
                        _bid[offset] = lvl[1];
                        _unclassified[offset] = lvl[2];
                        _ask[offset] = lvl[3];
                    }
                }
            }
        }

        public double Low { get; }
        public double High { get; }
        public long TotalVolume { get; }
        public long Trades { get; }
        public long BarDelta { get; }
        public long MaxSeenDelta { get; }
        public long MinSeenDelta { get; }

        private long ToTick(double price) => (long)Math.Round(price / _tickSize, MidpointRounding.AwayFromZero);

        private long VolumeAt(long[] side, double price)
        {
            long idx = ToTick(price) - _lowTick;
            return idx < 0 || idx >= side.Length ? 0 : side[(int)idx];
        }

        public long GetBidVolumeForPrice(double price) => VolumeAt(_bid, price);
        public long GetAskVolumeForPrice(double price) => VolumeAt(_ask, price);
        public long GetTotalVolumeForPrice(double price) => VolumeAt(_bid, price) + VolumeAt(_ask, price) + VolumeAt(_unclassified, price);
    }

    public sealed class VolumetricBarsType : NinjaTrader.Data.BarsType
    {
        public List<VolumetricBarVolumes> Volumes { get; } = new List<VolumetricBarVolumes>();
    }
}

namespace NinjaTrader.Gui.Tools
{
    public sealed class SimpleFont
    {
        public SimpleFont(string name = "Segoe UI", double size = 10)
        {
            Name = name;
            Size = size;
        }
        public string Name { get; set; }
        public double Size { get; set; }
        public bool Bold { get; set; }
        public bool Italic { get; set; }
        public TextFormat ToDirectWriteTextFormat() => new TextFormat(Name, (float)Size, Bold, Italic);
    }
}

namespace NinjaTrader.Gui
{
    public enum PlotStyle { Line, Bar, Dot, Square, TriangleUp, TriangleDown }
    public enum DashStyleHelper { Solid, Dash, Dot, DashDot, DashDotDot }

    public sealed class Stroke
    {
        public Stroke(Brush brush, float width = 1f) { Brush = brush; Width = width; }
        public Brush Brush { get; set; }
        public float Width { get; set; }
    }
}

namespace NinjaTrader.Gui.Chart
{
    public enum ScaleJustification { Right, Left, Overlay }

    public sealed class ChartPanel
    {
        public int X { get; set; }
        public int Y { get; set; }
        public int W { get; set; } = 1320;
        public int H { get; set; } = 600;
    }

    public sealed class ChartScale
    {
        public double MinValue { get; set; }
        public double MaxValue { get; set; }
        public double TopY { get; set; } = 16;
        public double BottomY { get; set; } = 564;
        public float GetYByValue(double value)
        {
            double span = Math.Max(1e-9, MaxValue - MinValue);
            return (float)(TopY + (MaxValue - value) / span * (BottomY - TopY));
        }
    }

    public sealed class ChartBars
    {
        public int FromIndex { get; set; }
        public int ToIndex { get; set; }
        public int Count { get; set; }
        public int GetBarIdxByX(ChartControl chart, int x) => chart != null ? chart.GetBarIdxByX(x) : 0;
    }

    public sealed class ChartControl : FrameworkElement
    {
        public float CanvasLeft { get; set; } = 12f;
        public float CanvasRight { get; set; } = 1320f;
        public new double ActualWidth { get; set; } = 1400;
        public new double ActualHeight { get; set; } = 650;
        public int FromIndex { get; set; }
        public int ToIndex { get; set; }
        public float BarSpacing { get; set; } = 14f;
        public double BarWidth { get; set; } = 8;
        public PresentationSource PresentationSource { get; set; }

        public float GetXByBarIndex(ChartBars bars, int barIndex)
        {
            int from = bars?.FromIndex ?? FromIndex;
            int count = Math.Max(25, (bars?.ToIndex ?? ToIndex) - from + 1);
            float step = (CanvasRight - CanvasLeft) / count;
            return (float)(CanvasLeft + (barIndex - from + 0.5) * step);
        }

        public int GetBarIdxByX(float x)
        {
            int count = Math.Max(25, ToIndex - FromIndex + 1);
            float step = (CanvasRight - CanvasLeft) / count;
            return FromIndex + (int)Math.Floor((x - CanvasLeft) / Math.Max(1f, step));
        }
    }

    public static class ChartingExtensions
    {
        public static int ConvertToHorizontalPixels(double dips, PresentationSource source) => (int)Math.Round(dips);
        public static int ConvertToVerticalPixels(double dips, PresentationSource source) => (int)Math.Round(dips);
    }
}

namespace NinjaTrader.NinjaScript.DrawingTools
{
    public enum TextPosition { TopLeft, TopRight, BottomLeft, BottomRight, Center }

    public sealed class DrawEventRecord
    {
        public int Bar { get; set; }
        public int StartBar { get; set; }
        public string Kind { get; set; }
        public string Tag { get; set; }
        public double Price { get; set; }
        public double StartPrice { get; set; }
        public string Text { get; set; }
        public string ColorHex { get; set; }
        public int Width { get; set; } = 1;
        public string Dash { get; set; }
        public bool OnPricePanel { get; set; }
        public int YPixelOffset { get; set; }
        public string Owner { get; set; }
    }

    public static class Draw
    {
        public static readonly List<DrawEventRecord> Events = new List<DrawEventRecord>();
        public static readonly Dictionary<object, Dictionary<string, DrawEventRecord>> ObjectsByOwner =
            new Dictionary<object, Dictionary<string, DrawEventRecord>>();

        private static string BrushHex(Brush b)
        {
            if (b is SolidColorBrush scb)
            {
                var c = scb.Color;
                return $"#{c.A:X2}{c.R:X2}{c.G:X2}{c.B:X2}";
            }
            return "#FFFFFFFF";
        }

        private static void Record(NinjaTrader.Gui.NinjaScript.IndicatorRenderBase owner, DrawEventRecord rec)
        {
            Events.Add(rec);
            if (owner != null && !string.IsNullOrEmpty(rec.Tag))
            {
                if (!ObjectsByOwner.TryGetValue(owner, out var map))
                {
                    map = new Dictionary<string, DrawEventRecord>();
                    ObjectsByOwner[owner] = map;
                }
                map[rec.Tag] = rec;
            }
        }

        public static void Remove(NinjaTrader.Gui.NinjaScript.IndicatorRenderBase owner, string tag)
        {
            if (owner != null && !string.IsNullOrEmpty(tag) && ObjectsByOwner.TryGetValue(owner, out var map))
                map.Remove(tag);
        }

        public static void ClearOwner(NinjaTrader.Gui.NinjaScript.IndicatorRenderBase owner)
        {
            if (owner != null) ObjectsByOwner.Remove(owner);
        }

        public static void TextFixed(NinjaTrader.Gui.NinjaScript.IndicatorRenderBase owner, string tag, string text,
            TextPosition position, Brush textBrush, NinjaTrader.Gui.Tools.SimpleFont font, Brush outlineBrush, Brush areaBrush, int areaOpacity)
        {
            Record(owner, new DrawEventRecord { Bar = owner?.CurrentBar ?? -1, Kind = "TextFixed", Tag = tag, Text = text, ColorHex = BrushHex(textBrush), OnPricePanel = owner?.DrawOnPricePanel ?? false, Owner = owner?.Name });
        }

        public static void Line(NinjaTrader.Gui.NinjaScript.IndicatorRenderBase owner, string tag, bool isAutoScale,
            int startBarsAgo, double startY, int endBarsAgo, double endY, Brush brush, NinjaTrader.Gui.DashStyleHelper dashStyle, int width)
        {
            int cur = owner?.CurrentBar ?? 0;
            Record(owner, new DrawEventRecord
            {
                StartBar = cur - startBarsAgo,
                StartPrice = startY,
                Bar = cur - endBarsAgo,
                Price = endY,
                Kind = "Line",
                Tag = tag,
                ColorHex = BrushHex(brush),
                Dash = dashStyle.ToString(),
                Width = Math.Max(1, width),
                OnPricePanel = owner?.DrawOnPricePanel ?? false,
                Owner = owner?.Name
            });
        }

        public static void Dot(NinjaTrader.Gui.NinjaScript.IndicatorRenderBase owner, string tag, bool isAutoScale, int barsAgo, double y, Brush brush)
        {
            Record(owner, new DrawEventRecord { Bar = (owner?.CurrentBar ?? 0) - barsAgo, Kind = "Dot", Tag = tag, Price = y, ColorHex = BrushHex(brush), OnPricePanel = owner?.DrawOnPricePanel ?? false, Owner = owner?.Name });
        }

        public static void TriangleUp(NinjaTrader.Gui.NinjaScript.IndicatorRenderBase owner, string tag, bool isAutoScale, int barsAgo, double y, Brush brush)
        {
            Record(owner, new DrawEventRecord { Bar = (owner?.CurrentBar ?? 0) - barsAgo, Kind = "TriangleUp", Tag = tag, Price = y, ColorHex = BrushHex(brush), OnPricePanel = owner?.DrawOnPricePanel ?? false, Owner = owner?.Name });
        }

        public static void TriangleDown(NinjaTrader.Gui.NinjaScript.IndicatorRenderBase owner, string tag, bool isAutoScale, int barsAgo, double y, Brush brush)
        {
            Record(owner, new DrawEventRecord { Bar = (owner?.CurrentBar ?? 0) - barsAgo, Kind = "TriangleDown", Tag = tag, Price = y, ColorHex = BrushHex(brush), OnPricePanel = owner?.DrawOnPricePanel ?? false, Owner = owner?.Name });
        }

        public static void Text(NinjaTrader.Gui.NinjaScript.IndicatorRenderBase owner, string tag, bool isAutoScale, string text, int barsAgo, double y,
            int yPixelOffset, Brush textBrush, NinjaTrader.Gui.Tools.SimpleFont font, TextAlignment alignment, Brush outlineBrush, Brush areaBrush, int areaOpacity)
        {
            Record(owner, new DrawEventRecord { Bar = (owner?.CurrentBar ?? 0) - barsAgo, Kind = "Text", Tag = tag, Price = y, YPixelOffset = yPixelOffset, Text = text, ColorHex = BrushHex(textBrush), OnPricePanel = owner?.DrawOnPricePanel ?? false, Owner = owner?.Name });
        }
    }
}

namespace NinjaTrader.NinjaScript
{
    public enum State { SetDefaults, Configure, Active, DataLoaded, Historical, Transition, Realtime, Terminated }
    public enum Calculate { OnBarClose, OnEachTick, OnPriceChange }
    public enum MaximumBarsLookBack { TwoHundredFiftySix, Infinite }

    [AttributeUsage(AttributeTargets.Property)]
    public sealed class NinjaScriptPropertyAttribute : Attribute { }

    public static class Serialize
    {
        public static string BrushToString(Brush brush)
        {
            if (brush is SolidColorBrush scb)
            {
                var c = scb.Color;
                return $"#{c.A:X2}{c.R:X2}{c.G:X2}{c.B:X2}";
            }
            return "#FFFFFFFF";
        }

        public static Brush StringToBrush(string text)
        {
            if (string.IsNullOrWhiteSpace(text)) return Brushes.Transparent;
            var obj = ColorConverter.ConvertFromString(text.Trim());
            if (obj is Color c)
            {
                var b = new SolidColorBrush(c);
                b.Freeze();
                return b;
            }
            return Brushes.Transparent;
        }
    }

    public interface ISeries<T>
    {
        T this[int barsAgo] { get; }
        int Count { get; }
        T GetValueAt(int barIndex);
        bool IsValidDataPointAt(int barIndex);
    }

    public class Series<T> : ISeries<T>
    {
        private readonly NinjaTrader.Gui.NinjaScript.IndicatorRenderBase _owner;
        private readonly List<T> _values = new List<T>();
        private readonly List<bool> _valid = new List<bool>();

        public Series(NinjaTrader.Gui.NinjaScript.IndicatorRenderBase owner, MaximumBarsLookBack lookBack = MaximumBarsLookBack.Infinite)
        {
            _owner = owner;
        }

        private void EnsureSize(int idx)
        {
            while (_values.Count <= idx)
            {
                _values.Add(default(T));
                _valid.Add(false);
            }
        }

        public T this[int barsAgo]
        {
            get
            {
                int idx = (_owner?.CurrentBar ?? 0) - barsAgo;
                if (idx < 0 || idx >= _values.Count) return default(T);
                return _values[idx];
            }
            set
            {
                int idx = (_owner?.CurrentBar ?? 0) - barsAgo;
                if (idx < 0) return;
                EnsureSize(idx);
                _values[idx] = value;
                _valid[idx] = true;
            }
        }

        public int Count => _values.Count;

        public T GetValueAt(int barIndex)
        {
            if (barIndex < 0 || barIndex >= _values.Count) return default(T);
            return _values[barIndex];
        }

        public bool IsValidDataPointAt(int barIndex)
        {
            return barIndex >= 0 && barIndex < _valid.Count && _valid[barIndex];
        }
    }

    public sealed class ListSeries<T> : ISeries<T>
    {
        private readonly Func<int> _currentBar;
        private readonly List<T> _items;
        public ListSeries(Func<int> currentBar, List<T> items)
        {
            _currentBar = currentBar;
            _items = items;
        }
        public T this[int barsAgo]
        {
            get
            {
                int idx = _currentBar() - barsAgo;
                if (idx < 0 || idx >= _items.Count) return default(T);
                return _items[idx];
            }
        }
        public int Count => _items.Count;
        public T GetValueAt(int barIndex) => barIndex >= 0 && barIndex < _items.Count ? _items[barIndex] : default(T);
        public bool IsValidDataPointAt(int barIndex) => barIndex >= 0 && barIndex < _items.Count;
    }

    public class MarketAnalyzerColumnBase
    {
        protected NinjaTrader.NinjaScript.Indicators.Indicator indicator;
        public ISeries<double> Input => indicator?.Input;
    }
}

namespace NinjaTrader.Gui.NinjaScript
{
    public class StrategyRenderBase
    {
        protected NinjaTrader.NinjaScript.Indicators.Indicator indicator;
        public NinjaTrader.NinjaScript.ISeries<double> Input => indicator?.Input;
    }

    public class IndicatorRenderBase
    {
        public string Name { get; set; }
        public string Description { get; set; }
        public NinjaTrader.NinjaScript.State State { get; protected set; }
        public NinjaTrader.NinjaScript.Calculate Calculate { get; set; }
        public bool IsOverlay { get; set; }
        public bool IsAutoScale { get; set; }
        public double MinValue { get; set; }
        public double MaxValue { get; set; }
        public bool DisplayInDataBox { get; set; }
        public bool DrawOnPricePanel { get; set; }
        public bool PaintPriceMarkers { get; set; }
        public NinjaTrader.Gui.Chart.ScaleJustification ScaleJustification { get; set; }
        public bool IsSuspendedWhileInactive { get; set; }
        public NinjaTrader.NinjaScript.MaximumBarsLookBack MaximumBarsLookBack { get; set; }

        public NinjaTrader.Cbi.Instrument Instrument { get; set; }
        public NinjaTrader.Data.Bars Bars { get; set; }
        public NinjaTrader.Data.BarsPeriod BarsPeriod { get; set; }
        public double TickSize => Instrument?.MasterInstrument?.TickSize ?? 0.25;
        public int CurrentBar { get; set; } = -1;

        public NinjaTrader.NinjaScript.ISeries<double> Input { get; set; }
        public NinjaTrader.NinjaScript.ISeries<double> Open { get; set; }
        public NinjaTrader.NinjaScript.ISeries<double> High { get; set; }
        public NinjaTrader.NinjaScript.ISeries<double> Low { get; set; }
        public NinjaTrader.NinjaScript.ISeries<double> Close { get; set; }
        public NinjaTrader.NinjaScript.ISeries<double> Volume { get; set; }
        public NinjaTrader.NinjaScript.ISeries<DateTime> Time { get; set; }

        public List<NinjaTrader.NinjaScript.Series<double>> Values { get; } = new List<NinjaTrader.NinjaScript.Series<double>>();
        public NinjaTrader.NinjaScript.Series<double> Value => Values.Count > 0 ? Values[0] : null;
        public List<NinjaTrader.NinjaScript.Series<Brush>> PlotBrushes { get; } = new List<NinjaTrader.NinjaScript.Series<Brush>>();

        public NinjaTrader.Gui.Chart.ChartControl ChartControl { get; set; }
        public NinjaTrader.Gui.Chart.ChartScale ChartScale { get; set; }
        public NinjaTrader.Gui.Chart.ChartBars ChartBars { get; set; }
        public NinjaTrader.Gui.Chart.ChartPanel ChartPanel { get; set; }
        public RenderTarget RenderTarget { get; set; }
        public List<UIElement> UserControlCollection { get; } = new List<UIElement>();
        public virtual string DisplayName => Name;

        internal int _lastUpdatedBar = -1;
        internal int _barUpdateCount;
        internal readonly List<Action<int>> _childUpdaters = new List<Action<int>>();
        internal readonly List<Action<int>> _formingBarSetters = new List<Action<int>>();
        public readonly List<string> Logs = new List<string>();
        public readonly List<string> Alerts = new List<string>();

        protected void AddPlot(NinjaTrader.Gui.Stroke stroke, NinjaTrader.Gui.PlotStyle style, string name)
        {
            Values.Add(new NinjaTrader.NinjaScript.Series<double>(this, NinjaTrader.NinjaScript.MaximumBarsLookBack.Infinite));
            PlotBrushes.Add(new NinjaTrader.NinjaScript.Series<Brush>(this, NinjaTrader.NinjaScript.MaximumBarsLookBack.Infinite));
        }

        protected void SetZOrder(int zOrder) { }
        protected void ForceRefresh() { }
        protected void RemoveDrawObject(string tag) => NinjaTrader.NinjaScript.DrawingTools.Draw.Remove(this, tag);
        public virtual void OnCalculateMinMax() { }
        protected int ToTime(DateTime time) => time.Hour * 10000 + time.Minute * 100 + time.Second;
        protected void Print(string message) => Logs.Add(message);
        protected void Alert(string id, NinjaTrader.Cbi.Priority priority, string message, string soundLocation, int rearmSeconds, Brush backBrush, Brush foreBrush)
            => Alerts.Add($"{id}:{message}");

        public void SetHostState(NinjaTrader.NinjaScript.State state)
        {
            State = state;
            OnStateChange();
        }

        public void Update() => Update(CurrentBar, 0);

        public void Update(int bar, int barsInProgress)
        {
            if (bar < 0) return;
            while (_lastUpdatedBar < bar)
            {
                _lastUpdatedBar++;
                CurrentBar = _lastUpdatedBar;
                foreach (var updater in _childUpdaters) updater(CurrentBar);
                _barUpdateCount++;
                OnBarUpdate();
            }
        }

        // NinjaTrader keeps the bar that is still building as CurrentBar while Calculate is
        // OnBarClose, so market-data handlers run with CurrentBar == the forming bar and only
        // get OnBarUpdate once that bar closes. The replay dispatches a completed bar's ticks
        // through the host loop, so it marks that bar as forming here instead.
        // _lastUpdatedBar is deliberately left alone: Update(bar, 0) must still run OnBarUpdate
        // exactly once for this bar, neither earlier nor twice.
        public void SetFormingBar(int bar)
        {
            if (bar < 0) return;
            CurrentBar = bar;
            SyncCachedBarIndex(bar);
            for (int i = 0; i < _formingBarSetters.Count; i++) _formingBarSetters[i](bar);
        }

        // OrderFlowContextBrain copies CurrentBar into its private _currentBarIdx at the top of
        // OnBarUpdate and stamps OnMarketData markers/zones/audit rows with that copy. The original
        // sources are compiled unmodified, so a forming-bar change has to reach the cached copy here.
        private System.Reflection.FieldInfo _cachedBarIndexField;
        private bool _cachedBarIndexProbed;

        private void SyncCachedBarIndex(int bar)
        {
            if (!_cachedBarIndexProbed)
            {
                _cachedBarIndexProbed = true;
                var field = GetType().GetField("_currentBarIdx",
                    System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic);
                if (field != null && field.FieldType == typeof(int)) _cachedBarIndexField = field;
            }
            _cachedBarIndexField?.SetValue(this, bar);
        }

        public void InvokeOnMarketData(NinjaTrader.Data.MarketDataEventArgs e) => OnMarketData(e);
        public void InvokeOnMarketDepth(NinjaTrader.Data.MarketDepthEventArgs e) => OnMarketDepth(e);
        public void InvokeOnRender(NinjaTrader.Gui.Chart.ChartControl cc, NinjaTrader.Gui.Chart.ChartScale cs, RenderTarget rt, NinjaTrader.Gui.Chart.ChartBars cb, NinjaTrader.Gui.Chart.ChartPanel cp)
        {
            ChartControl = cc;
            ChartScale = cs;
            RenderTarget = rt;
            ChartBars = cb;
            ChartPanel = cp;
            OnRender(cc, cs);
        }

        public IndicatorRenderBase()
        {
            SetHostState(NinjaTrader.NinjaScript.State.SetDefaults);
        }

        public bool EqualsInput(NinjaTrader.NinjaScript.ISeries<double> input) => ReferenceEquals(Input, input);

        protected T CacheIndicator<T>(T instance, NinjaTrader.NinjaScript.ISeries<double> input, ref T[] cache) where T : IndicatorRenderBase
        {
            instance.Instrument = Instrument;
            instance.Bars = Bars;
            instance.BarsPeriod = BarsPeriod;
            instance.Input = input ?? Close;
            instance.Open = Open;
            instance.High = High;
            instance.Low = Low;
            instance.Close = Close;
            instance.Volume = Volume;
            instance.Time = Time;
            instance.ChartControl = ChartControl;
            instance.ChartBars = ChartBars;
            instance.ChartPanel = ChartPanel;
            instance.SetHostState(NinjaTrader.NinjaScript.State.Configure);
            instance.SetHostState(NinjaTrader.NinjaScript.State.DataLoaded);
            instance.SetHostState(NinjaTrader.NinjaScript.State.Historical);
            _formingBarSetters.Add(b => instance.SetFormingBar(b));
            cache = new[] { instance };
            return instance;
        }

        protected virtual void OnStateChange() { }
        protected virtual void OnBarUpdate() { }
        protected virtual void OnMarketData(NinjaTrader.Data.MarketDataEventArgs e) { }
        protected virtual void OnMarketDepth(NinjaTrader.Data.MarketDepthEventArgs e) { }
        protected virtual void OnConnectionStatusUpdate(NinjaTrader.Cbi.ConnectionStatusEventArgs update) { }
        protected virtual void OnRender(NinjaTrader.Gui.Chart.ChartControl chartControl, NinjaTrader.Gui.Chart.ChartScale chartScale) { }
    }
}

namespace NinjaTrader.NinjaScript.Indicators
{
    public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
    {
        private readonly Dictionary<string, object> _builtinCache = new Dictionary<string, object>();

        private T GetOrCreateBuiltin<T>(string key, Func<T> factory, Action<T, int> step)
        {
            if (!_builtinCache.TryGetValue(key, out object obj))
            {
                var created = factory();
                _builtinCache[key] = created;
                _childUpdaters.Add(b => step(created, b));
                for (int b = 0; b <= CurrentBar; b++) step(created, b);
                return created;
            }
            return (T)obj;
        }

        public ATR ATR(int period)
        {
            return GetOrCreateBuiltin($"ATR:{period}", () => new ATR(this, period), (ind, b) => ind.Step(b));
        }

        public Bollinger Bollinger(double numStdDev, int period)
        {
            return GetOrCreateBuiltin($"BB:{numStdDev}:{period}", () => new Bollinger(this, numStdDev, period), (ind, b) => ind.Step(b));
        }

        public RSI RSI(int period, int smooth)
        {
            return GetOrCreateBuiltin($"RSI:{period}:{smooth}", () => new RSI(this, period, smooth), (ind, b) => ind.Step(b));
        }

        public EMA EMA(ISeries<double> input, int period)
        {
            string key = $"EMA:{System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(input)}:{period}";
            return GetOrCreateBuiltin(key, () => new EMA(this, input, period), (ind, b) => ind.Step(b));
        }

        public MAX MAX(ISeries<double> input, int period)
        {
            string key = $"MAX:{System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(input)}:{period}";
            return GetOrCreateBuiltin(key, () => new MAX(this, input, period), (ind, b) => ind.Step(b));
        }

        public MIN MIN(ISeries<double> input, int period)
        {
            string key = $"MIN:{System.Runtime.CompilerServices.RuntimeHelpers.GetHashCode(input)}:{period}";
            return GetOrCreateBuiltin(key, () => new MIN(this, input, period), (ind, b) => ind.Step(b));
        }
    }

    public sealed class ATR : NinjaTrader.NinjaScript.Series<double>
    {
        private readonly NinjaTrader.Gui.NinjaScript.IndicatorRenderBase _owner;
        private readonly int _period;
        private int _last = -1;
        public ATR(NinjaTrader.Gui.NinjaScript.IndicatorRenderBase owner, int period) : base(owner)
        {
            _owner = owner; _period = Math.Max(1, period);
        }
        public void Step(int bar)
        {
            if (bar <= _last) return;
            _last = bar;
            double high = _owner.High.GetValueAt(bar);
            double low = _owner.Low.GetValueAt(bar);
            double tr;
            if (bar == 0) tr = high - low;
            else
            {
                double prevClose = _owner.Close.GetValueAt(bar - 1);
                tr = Math.Max(high - low, Math.Max(Math.Abs(high - prevClose), Math.Abs(low - prevClose)));
            }
            if (bar == 0) this[0] = tr;
            else
            {
                int n = Math.Min(bar + 1, _period);
                this[0] = (GetValueAt(bar - 1) * (n - 1) + tr) / n;
            }
        }
    }

    public sealed class Bollinger
    {
        private readonly NinjaTrader.Gui.NinjaScript.IndicatorRenderBase _owner;
        private readonly double _numStdDev;
        private readonly int _period;
        private int _last = -1;
        public Series<double> Upper { get; }
        public Series<double> Middle { get; }
        public Series<double> Lower { get; }
        public Bollinger(NinjaTrader.Gui.NinjaScript.IndicatorRenderBase owner, double numStdDev, int period)
        {
            _owner = owner; _numStdDev = numStdDev; _period = Math.Max(1, period);
            Upper = new Series<double>(owner);
            Middle = new Series<double>(owner);
            Lower = new Series<double>(owner);
        }
        public void Step(int bar)
        {
            if (bar <= _last) return;
            _last = bar;
            int n = Math.Min(bar + 1, _period);
            double sum = 0;
            for (int i = 0; i < n; i++) sum += _owner.Close.GetValueAt(bar - i);
            double mean = sum / n;
            double sq = 0;
            for (int i = 0; i < n; i++)
            {
                double d = _owner.Close.GetValueAt(bar - i) - mean;
                sq += d * d;
            }
            double sd = Math.Sqrt(sq / n);
            Middle[0] = mean;
            Upper[0] = mean + _numStdDev * sd;
            Lower[0] = mean - _numStdDev * sd;
        }
    }

    public sealed class RSI : NinjaTrader.NinjaScript.Series<double>
    {
        private readonly NinjaTrader.Gui.NinjaScript.IndicatorRenderBase _owner;
        private readonly int _period;
        private readonly int _smooth;
        private readonly Series<double> _up, _down, _avgUp, _avgDown, _raw;
        private int _last = -1;
        public RSI(NinjaTrader.Gui.NinjaScript.IndicatorRenderBase owner, int period, int smooth) : base(owner)
        {
            _owner = owner; _period = Math.Max(1, period); _smooth = Math.Max(1, smooth);
            _up = new Series<double>(owner);
            _down = new Series<double>(owner);
            _avgUp = new Series<double>(owner);
            _avgDown = new Series<double>(owner);
            _raw = new Series<double>(owner);
        }
        public void Step(int bar)
        {
            if (bar <= _last) return;
            _last = bar;
            if (bar == 0)
            {
                _up[0] = _down[0] = _avgUp[0] = _avgDown[0] = 0;
                _raw[0] = this[0] = 50;
                return;
            }
            double diff = _owner.Close.GetValueAt(bar) - _owner.Close.GetValueAt(bar - 1);
            double u = diff > 0 ? diff : 0;
            double d = diff < 0 ? -diff : 0;
            _up[0] = u; _down[0] = d;
            double au, ad;
            if (bar < _period)
            {
                double su = 0, sd = 0;
                for (int i = 1; i <= bar; i++) { su += _up.GetValueAt(i); sd += _down.GetValueAt(i); }
                au = su / _period;
                ad = sd / _period;
            }
            else if (bar == _period)
            {
                double su = 0, sd = 0;
                for (int i = 1; i <= _period; i++) { su += _up.GetValueAt(i); sd += _down.GetValueAt(i); }
                au = su / _period;
                ad = sd / _period;
            }
            else
            {
                au = (_avgUp.GetValueAt(bar - 1) * (_period - 1) + u) / _period;
                ad = (_avgDown.GetValueAt(bar - 1) * (_period - 1) + d) / _period;
            }
            _avgUp[0] = au; _avgDown[0] = ad;
            double val = ad == 0 ? 100.0 : 100.0 - 100.0 / (1.0 + au / ad);
            _raw[0] = val;
            if (_smooth <= 1) this[0] = val;
            else
            {
                int n = Math.Min(bar + 1, _smooth);
                double s = 0;
                for (int i = 0; i < n; i++) s += _raw.GetValueAt(bar - i);
                this[0] = s / n;
            }
        }
    }

    public sealed class EMA : NinjaTrader.NinjaScript.Series<double>
    {
        private readonly ISeries<double> _input;
        private readonly double _k;
        private int _last = -1;
        public EMA(NinjaTrader.Gui.NinjaScript.IndicatorRenderBase owner, ISeries<double> input, int period) : base(owner)
        {
            _input = input;
            _k = 2.0 / (1.0 + Math.Max(1, period));
        }
        public void Step(int bar)
        {
            if (bar <= _last) return;
            _last = bar;
            double x = _input.GetValueAt(bar);
            this[0] = bar == 0 ? x : x * _k + GetValueAt(bar - 1) * (1.0 - _k);
        }
    }

    public sealed class MAX : NinjaTrader.NinjaScript.Series<double>
    {
        private readonly ISeries<double> _input;
        private readonly int _period;
        private int _last = -1;
        public MAX(NinjaTrader.Gui.NinjaScript.IndicatorRenderBase owner, ISeries<double> input, int period) : base(owner)
        {
            _input = input; _period = Math.Max(1, period);
        }
        public void Step(int bar)
        {
            if (bar <= _last) return;
            _last = bar;
            int n = Math.Min(bar + 1, _period);
            double m = double.MinValue;
            for (int i = 0; i < n; i++) m = Math.Max(m, _input.GetValueAt(bar - i));
            this[0] = m;
        }
    }

    public sealed class MIN : NinjaTrader.NinjaScript.Series<double>
    {
        private readonly ISeries<double> _input;
        private readonly int _period;
        private int _last = -1;
        public MIN(NinjaTrader.Gui.NinjaScript.IndicatorRenderBase owner, ISeries<double> input, int period) : base(owner)
        {
            _input = input; _period = Math.Max(1, period);
        }
        public void Step(int bar)
        {
            if (bar <= _last) return;
            _last = bar;
            int n = Math.Min(bar + 1, _period);
            double m = double.MaxValue;
            for (int i = 0; i < n; i++) m = Math.Min(m, _input.GetValueAt(bar - i));
            this[0] = m;
        }
    }
}
