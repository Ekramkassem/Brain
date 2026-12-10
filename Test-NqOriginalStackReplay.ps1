param(
    [string] $BarsPath = "$PSScriptRoot/NQ-20261125-wire-reconciled-bars.json",
    [string] $OutputPath,
    [string] $SettingsPath
)

$ErrorActionPreference = 'Stop'
$indicator = Get-Content -Raw -LiteralPath "$PSScriptRoot/OrderFlowContextBrain.cs"
$volumetricBar = Get-Content -Raw -LiteralPath "$PSScriptRoot/BrainLocalVolumetricBar.cs"
$drawing = Get-Content -Raw -LiteralPath "$PSScriptRoot/BrainLocalDrawing.cs"
$efforts = Get-Content -Raw -LiteralPath "$PSScriptRoot/smartDeepEffortsNQ.cs"
function Read-Members($Start, $End) {
    $first = $indicator.IndexOf($Start)
    $last = $indicator.IndexOf($End, $first + $Start.Length)
    if ($first -lt 0 -or $last -le $first) { throw "Indicator members missing: $Start" }
    $indicator.Substring($first, $last - $first)
}

$zone = Read-Members 'private class StackedImbalanceZone' 'private class SessionVolumeProfile'
$touch = Read-Members 'private static void UpdateZoneTest' 'private SessionVolumeProfile BuildVolumeProfile'
$detect = Read-Members 'private void DetectStackedImbalances' 'private Dictionary<long, long> SelectComparisonProfile'
$tapeClass = Read-Members 'private sealed class TapeBar' 'private class BarReview'
$readTape = Read-Members 'private TapeBar ReadTapeSpeed(' 'private static string TapeAdvisory'
$drawStack = Read-Members 'private void DrawStackedImbalanceZones(' 'private void DrawSessionVolumeProfiles('
$profileRule = Read-Members 'private void ComputeProfileAndTpo()' 'private void UpdateVolatilityGexProxy()'
$effortStart = $efforts.IndexOf('private bool IsEffortCandle(')
$effortEnd = $efforts.IndexOf('private void EmitZone(', $effortStart)
if ($effortStart -lt 0 -or $effortEnd -le $effortStart) { throw 'Missing original effort candle rule.' }
$effortRule = $efforts.Substring($effortStart, $effortEnd - $effortStart)
$effortConstants = [regex]::Matches($efforts, 'private const (?:double|int) (?:MinEffortPct|MaxEffortPct|MaxDeltaPerBodyTick|MaxCandleSeconds)\s*=\s*[\d.]+;').Value
if ($effortConstants.Count -ne 4) { throw 'Missing original effort candle thresholds.' }

$recordedSettings = @{}
if ($SettingsPath) {
    foreach ($line in Get-Content -LiteralPath $SettingsPath) {
        if ($line -match '^"((?:StackedImbalance|Tape)[A-Za-z]+)","([\d.]+|True|False|Trades|Volume|AbsDelta|Delta)"$') {
            $recordedSettings[$Matches[1]] = $Matches[2]
        }
        if ($line -match '^"StackedImbalanceStyle","(CenterLine|BoundaryLines|ShadedBand)"$') {
            $recordedSettings['StackedImbalanceStyle'] = $Matches[1]
        }
        if ($line -match '^"ShowStackedImbalanceMilestones","(True|False)"$') {
            $recordedSettings['ShowStackedImbalanceMilestones'] = $Matches[1]
        }
        if ($line -match '^"ValueAreaPercent","([\d.]+)"$') {
            $recordedSettings['ValueAreaPercent'] = $Matches[1]
        }
    }
}
$settings = foreach ($name in @('Ratio', 'MinLevels', 'MinVolume', 'MinDifference', 'IgnoreZero')) {
    $property = "StackedImbalance$name"
    $match = [regex]::Match($indicator, "\b$property\s*=\s*([\d.]+|true|false)\s*;")
    if (!$match.Success) { throw "Indicator default missing: $property" }
    $value = ($recordedSettings[$property] ?? $match.Groups[1].Value).ToLowerInvariant()
    "private const $(if ($name -eq 'IgnoreZero') {'bool'} elseif ($name -eq 'Ratio') {'double'} else {'int'}) $property = $value;"
}
$tapeBaseline = [int]($recordedSettings['TapeBaselineBars'] ?? 30)
$tapeMultiplier = [double]($recordedSettings['TapeFastMultiplier'] ?? 1.8)
$tapeDelta = [double]($recordedSettings['TapeMinDeltaPct'] ?? 15)
$tapeMetric = $recordedSettings['TapeRateMetric'] ?? 'Trades'
if ($tapeMetric -notin @('Trades','Volume','AbsDelta','Delta')) {throw 'Unsupported tape metric.'}
$stackActive = [int]($recordedSettings['StackedImbalanceActiveLimit'] ?? 3)
$stackCompleted = [int]($recordedSettings['StackedImbalanceCompletedLimit'] ?? 2)
$stackLookback = [int]($recordedSettings['StackedImbalanceLookbackBars'] ?? 80)
$stackOpacity = [int]($recordedSettings['StackedImbalanceOpacity'] ?? 60)
$stackStyle = $recordedSettings['StackedImbalanceStyle'] ?? 'CenterLine'
$stackMilestones = ($recordedSettings['ShowStackedImbalanceMilestones'] ?? 'False').ToLowerInvariant()
$valueArea = [double]($recordedSettings['ValueAreaPercent'] ?? 70)

Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Linq;
using SharpDX;
using SharpDX.Direct2D1;

public sealed class BrainStackReplay
{
#pragma warning disable CS0649
    private readonly object _visualLock = new object();
    private readonly List<StackedImbalanceZone> _activeImbalanceZones = new List<StackedImbalanceZone>();
    private readonly List<StackedImbalanceZone> _closedImbalanceZones = new List<StackedImbalanceZone>();
    private int CurrentBar = -1;
    public List<int> StackFlags { get; } = new List<int>();
    private readonly double tick;
    public BrainStackReplay(double tickSize) { tick = tickSize; }
    private double FromTickKey(long key) { return key * tick; }
    $settings
    $zone
    $touch
    $detect
    $tapeClass
    $readTape
    $drawStack
    $profileRule
    private readonly Dictionary<long,long> _volProfile = new Dictionary<long,long>();
    private readonly Dictionary<long,HashSet<int>> _tpoProfile = new Dictionary<long,HashSet<int>>();
    private double _sessionPoc, _sessionVah, _sessionVal, _poorHigh, _poorLow;
    private double _sessionLow = double.PositiveInfinity, _sessionHigh = double.NegativeInfinity;
    private int _barsAcceptedAboveVah, _barsAcceptedBelowVal, _barsWasAboveVah, _barsWasBelowVal;
    private string _profileShape = "FORMING";
    private readonly TimeZoneInfo chartZone = TimeZoneInfo.FindSystemTimeZoneById("Egypt Standard Time");
    private const double ValueAreaPercent = $valueArea;
    public List<object[]> ProfileFrames { get; } = new List<object[]>();

    private void AccumulateProfile(BrainLocal.VolumetricBar bar)
    {
        int bucket = (int)(TimeZoneInfo.ConvertTimeFromUtc(bar.Time, chartZone).TimeOfDay.TotalMinutes / 30);
        _sessionLow = Math.Min(_sessionLow, bar.Low);
        _sessionHigh = Math.Max(_sessionHigh, bar.High);
        for (int level = 0; level < bar.LevelCount; level++)
        {
            double price = bar.Low + level * tick;
            long volume = bar.GetTotalVolumeForPrice(price);
            long key = (long)Math.Round(price / tick);
            _volProfile.TryGetValue(key, out long prior);
            _volProfile[key] = prior + volume;
            if (!_tpoProfile.TryGetValue(key, out var periods))
                _tpoProfile[key] = periods = new HashSet<int>();
            periods.Add(bucket);
        }
        ComputeProfileAndTpo();
        ProfileFrames.Add(new object[] { _sessionPoc, _sessionVah, _sessionVal, _profileShape, _poorHigh, _poorLow });
    }
    private enum ContextBrainImbalanceStyle { CenterLine, BoundaryLines, ShadedBand }
    private ContextBrainImbalanceStyle StackedImbalanceStyle = ContextBrainImbalanceStyle.$stackStyle;
    private int StackedImbalanceActiveLimit = $stackActive, StackedImbalanceCompletedLimit = $stackCompleted,
        StackedImbalanceLookbackBars = $stackLookback, StackedImbalanceOpacity = $stackOpacity;
    private bool ShowStackedImbalanceMilestones = $stackMilestones;
    private sealed class Viewport { public int FromIndex, ToIndex; }
    private sealed class ChartControl
    {
        public float CanvasLeft;
        public float GetXByBarIndex(Viewport bars, int bar) { return bar; }
    }
    private sealed class ChartScale
    {
        public double MinValue, MaxValue;
        public float GetYByValue(double value) { return (float)(-16 * value); }
    }
    private readonly Viewport ChartBars = new Viewport();
    private readonly ChartControl chart = new ChartControl();
    private readonly ChartScale scale = new ChartScale();
    private readonly RenderTarget RenderTarget = new RenderTarget();
    private readonly Queue<BrainLocal.VolumetricBar> visible = new Queue<BrainLocal.VolumetricBar>();
    public List<object[][]> StackDrawFrames { get; } = new List<object[][]>();
    $effortRule
    $effortConstants
    private enum ContextBrainTapeMetric { Trades, Volume, AbsDelta, Delta }
    private const ContextBrainTapeMetric TapeRateMetric = ContextBrainTapeMetric.$tapeMetric;
    private const int TapeBaselineBars = $tapeBaseline;
    private const double TapeFastMultiplier = $tapeMultiplier;
    private const double TapeMinDeltaPct = $tapeDelta;
    private readonly Queue<double> _tapeRates = new Queue<double>();
    private readonly int _sessionStartBarIdx = 0;
    private readonly DateTime[] Time = new DateTime[2];
    private readonly double[] Open = new double[1], High = new double[1], Low = new double[1], Close = new double[1];
    private double TickSize { get { return tick; } }
    private TapeBar previousTape;
    public List<object[]> TapeFrames { get; } = new List<object[]>();
    public List<bool> EffortFrames { get; } = new List<bool>();

    public void ScoreTape(long time, double open, double low, double high, double close, long trades, long volume, long delta)
    {
        Time[1] = Time[0];
        Time[0] = DateTimeOffset.FromUnixTimeMilliseconds(time).UtcDateTime;
        Open[0] = open; Low[0] = low; High[0] = high; Close[0] = close;
        previousTape = ReadTapeSpeed(previousTape, trades, volume, delta, CurrentBar == 0);
        TapeFrames.Add(new object[] { previousTape.Seconds, previousTape.TradesPerSecond, previousTape.ContractsPerSecond,
            previousTape.DeltaPerSecond, previousTape.Ratio, previousTape.Fast, previousTape.Direction,
            previousTape.Response, previousTape.Streak });
    }

    public List<ZoneEvent> ReplayBar(BrainLocal.VolumetricBar bar)
    {
        var ask = new long[bar.LevelCount];
        var bid = new long[bar.LevelCount];
        for (int i = 0; i < bar.LevelCount; i++)
        {
            double price = bar.Low + i * tick;
            ask[i] = bar.GetAskVolumeForPrice(price);
            bid[i] = bar.GetBidVolumeForPrice(price);
        }
        long time = new DateTimeOffset(bar.Time).ToUnixTimeMilliseconds();
        var events = Advance(time, bar.Low, bar.High, bar.Close, ask, bid);
        int duration = CurrentBar == 0 ? 0 : Math.Max(1, (int)(bar.Time - Time[0]).TotalSeconds);
        EffortFrames.Add(CurrentBar > 0 && IsEffortCandle(bar.BarDelta, Math.Max(1, bar.TotalVolume),
            bar.Open, bar.Close, tick, duration));
        ScoreTape(time, bar.Open, bar.Low, bar.High, bar.Close, bar.Trades, bar.TotalVolume, bar.BarDelta);
        AccumulateProfile(bar);
        visible.Enqueue(bar);
        if (visible.Count > 84) visible.Dequeue();
        ChartBars.ToIndex = CurrentBar;
        ChartBars.FromIndex = CurrentBar - visible.Count + 1;
        chart.CanvasLeft = ChartBars.FromIndex - 0.5f;
        double low = visible.Min(item => item.Low), high = visible.Max(item => item.High);
        double padding = Math.Max(1, (high - low) * 0.08);
        scale.MinValue = low - padding; scale.MaxValue = high + padding;
        RenderTarget.Commands.Clear();
        DrawStackedImbalanceZones(chart, scale, CurrentBar + 0.5f);
        StackDrawFrames.Add(RenderTarget.Commands.ToArray());
        return events;
    }

    public sealed class ZoneEvent
    {
        public double Bottom, Top;
        public bool IsBull;
        public int Bar, ZoneStart;
        public string Kind;
        public long Time;
    }

    private ZoneEvent Describe(StackedImbalanceZone zone, string kind, long time)
    {
        return new ZoneEvent { Bottom = zone.BottomPrice, Top = zone.TopPrice, IsBull = zone.IsBull,
            Bar = CurrentBar, ZoneStart = zone.StartBarIdx, Kind = kind, Time = time };
    }

    public List<ZoneEvent> Advance(long time, double low, double high, double close, long[] ask, long[] bid)
    {
        CurrentBar++;
        var events = new List<ZoneEvent>();
        for (int i = _activeImbalanceZones.Count - 1; i >= 0; i--)
        {
            var zone = _activeImbalanceZones[i];
            int touch = zone.FirstTouchBar, hold = zone.HoldBar;
            bool closed = zone.Update(CurrentBar, low, high, close);
            if (touch < 0 && zone.FirstTouchBar >= 0) events.Add(Describe(zone, "Touch", time));
            if (hold < 0 && zone.HoldBar >= 0) events.Add(Describe(zone, "Hold", time));
            if (closed)
            {
                events.Add(Describe(zone, "Invalidated", time));
                _closedImbalanceZones.Add(zone);
                _activeImbalanceZones.RemoveAt(i);
            }
        }
        int previousCount = _activeImbalanceZones.Count;
        DetectStackedImbalances((long)Math.Round(low / tick), ask, bid, out bool bull, out bool bear);
        StackFlags.Add((bull ? 1 : 0) | (bear ? 2 : 0));
        for (int i = previousCount; i < _activeImbalanceZones.Count; i++)
            events.Add(Describe(_activeImbalanceZones[i], "Stack", time));
        return events;
    }
}
$volumetricBar
$drawing
"@

$data = Get-Content -Raw -LiteralPath $BarsPath | ConvertFrom-Json
if ($data.columns[8] -ne 'footprint') { throw 'Expected 40 Range bars with a footprint array.' }
$tick = 0.25
$check = [BrainStackReplay]::new($tick)
$formed = $check.Advance(1, 100, 101, 101, [long[]]@(0,25,25,25,0), [long[]]@(5,5,5,0,0))
$tested = $check.Advance(2, 100, 101, 101, [long[]]@(0,0,0,0,0), [long[]]@(0,0,0,0,0))
$closed = $check.Advance(3, 99, 100, 99, [long[]]@(0,0,0,0,0), [long[]]@(0,0,0,0,0))
if ($formed.Count -ne 1 -or $formed[0].Kind -ne 'Stack' -or $formed[0].Bottom -ne 100.25 -or
    $formed[0].Top -ne 100.75 -or ($tested.Kind -join ',') -ne 'Touch,Hold' -or $closed[0].Kind -ne 'Invalidated') {
    throw 'Original stacked imbalance zone lifecycle check failed.'
}
$replay = [BrainStackReplay]::new($tick)
$events = foreach ($bar in $data.rows) {
    $footprint = [long[][]]::new($bar[8].Count)
    for ($i = 0; $i -lt $footprint.Length; $i++) { $footprint[$i] = [long[]]$bar[8][$i] }
    $inputBar = [BrainLocal.VolumetricBar]::new($bar[0], $bar[1], $bar[2], $bar[3], $bar[4],
        $bar[5], $bar[7], $bar[6], $bar[9], $bar[10], $tick, $footprint)
    $replay.ReplayBar($inputBar)
}
$summary = [ordered]@{
    Session = $data.date
    Bars = $data.rows.Count
    Events = @($events | Group-Object Kind | Select-Object Name, Count)
}
if ($OutputPath) {
    [ordered]@{ Summary = $summary; Events = @($events); StackFlags = $replay.StackFlags; TapeFrames = $replay.TapeFrames; EffortFrames = $replay.EffortFrames; StackDrawFrames = $replay.StackDrawFrames; ProfileFrames = $replay.ProfileFrames } | ConvertTo-Json -Depth 6 -Compress |
        Set-Content -LiteralPath $OutputPath -Encoding utf8
}
$summary | ConvertTo-Json -Depth 4
