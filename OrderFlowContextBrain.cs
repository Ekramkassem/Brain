#region Using declarations
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.ComponentModel;
using System.ComponentModel.DataAnnotations;
using System.IO;
using System.Linq;
using System.Windows;
using System.Windows.Media;
using System.Xml.Serialization;
using NinjaTrader.Cbi;
using NinjaTrader.Gui;
using NinjaTrader.Gui.Chart;
using NinjaTrader.Data;
using NinjaTrader.NinjaScript;
using NinjaTrader.NinjaScript.DrawingTools;
using SharpDX;
using DeepEffortsEngine = NinjaTrader.NinjaScript.Indicators.OrderFlowSniperEngine;
using SharpDX.Direct2D1;
using Brush = System.Windows.Media.Brush;
using SolidColorBrush = System.Windows.Media.SolidColorBrush;
#endregion

public enum ContextBrainRegime
{
    Calibrating, RangeRotation, TrendUp, TrendDown, FailedAuctionUp, FailedAuctionDown, Chop
}

public enum ContextBrainHudCorner
{
    TopLeft, TopRight, BottomLeft, BottomRight
}

public enum HeatmapVisualStyle
{
    Monochrome,
    Duo,
    Thermal
}

public enum ContextBrainDisplayMode
{
    Execution, Analysis
}

public enum ContextBrainTapeMetric
{
    Trades, Volume, AbsoluteDelta
}

public enum ContextBrainImbalanceStyle
{
    CenterLine, BoundaryLines, ShadedBand
}

public enum ContextBrainVwapAnchor
{
    Off, NewYorkOpen, LastChoch, Manual
}

public enum L2OrderFlowEventType
{
    None, BuyIceberg, SellIceberg, AggressiveBuySweep, AggressiveSellSweep, BidSpoofPull, AskSpoofPull, BuyStopRun, SellStopRun
}

public class ContextBrainSnapshot
{
    public DateTime UpdatedUtc, MarketTime;
    public double LastPrice;

    public ContextBrainRegime Regime;
    public int AllowedDirection;      // +1 Long Only, -1 Short Only, 2 Both, 0 Wait
    public int RecommendedProfile;    // 1 SniperStrict, 2 Balanced, 0 Disarm
    public string RegimeLabel, ActionBadge, ActionDetail, ProfileShape, LastStructureTag;
    public int StructureTrend, CvdFreightTrain;
    public bool IsPositiveGex, IsMicroBalance;

    public int EarlyAbsorptionDir;
    public double EarlyAbsorptionPx;
    public string EarlyAbsorptionText;

    public int ActiveRetestDir;
    public double ActiveRetestMidPx;
    public bool ActiveRetestTapped;

    public int LastZoneReactionDir;
    public double LastZoneReactionPx;
    public bool LastZoneReactionStar;
    public string ActiveSetupBanner;

    public int AlgoPressureDir, AlgoWaveCount;
    public string AlgoRadarText;

    public double SessionPoc, SessionVah, SessionVal, PriorPoc, PriorVah, PriorVal, VwapValue, PoorHigh, PoorLow;

    public bool HasLiveL2;
    public DateTime BidDepthTime, AskDepthTime;
    public long DepthEventsSeen;
    public int LiveBidLevels, LiveAskLevels, MaxDepthSpanTicks;
    public double BullProbPct, BearProbPct;
    public long NearBidContracts, NearAskContracts;

    public L2OrderFlowEventType LastL2EventType;
    public double LastL2EventPrice;
    public string LastL2EventText;

    public double RealisticUpTarget, RealisticDownTarget, DefendingBidWall, DefendingAskWall;
    public long RealisticUpTargetSize, RealisticDownTargetSize, DefendingBidWallSize, DefendingAskWallSize;
    public string RealisticUpTargetLabel, RealisticDownTargetLabel;

    internal bool IsDepthRecent(DateTime marketTime)
    {
        return IsDepthRecent(marketTime, BidDepthTime, AskDepthTime);
    }

    internal static bool IsDepthRecent(DateTime marketTime, DateTime bidTime, DateTime askTime)
    {
        // Compare market timestamps so Playback speed does not change this cutoff.
        DateTime latestDepth = bidTime > askTime ? bidTime : askTime;
        if (marketTime < latestDepth) marketTime = latestDepth;
        return bidTime != DateTime.MinValue && askTime != DateTime.MinValue
            && (marketTime - bidTime).TotalSeconds <= 3.0
            && (marketTime - askTime).TotalSeconds <= 3.0;
    }

    internal ContextBrainSnapshot WithoutDepth()
    {
        var copy = (ContextBrainSnapshot)MemberwiseClone();
        copy.HasLiveL2 = false;
        copy.LiveBidLevels = copy.LiveAskLevels = copy.MaxDepthSpanTicks = 0;
        copy.NearBidContracts = copy.NearAskContracts = 0;
        copy.BullProbPct = copy.BearProbPct = 50.0;
        copy.DefendingBidWall = copy.DefendingAskWall = 0;
        copy.DefendingBidWallSize = copy.DefendingAskWallSize = 0;

        if (copy.RealisticUpTargetSize > 0)
        {
            copy.RealisticUpTarget = copy.RealisticUpTargetSize = 0;
            copy.RealisticUpTargetLabel = "OPEN SKY";
        }
        if (copy.RealisticDownTargetSize > 0)
        {
            copy.RealisticDownTarget = copy.RealisticDownTargetSize = 0;
            copy.RealisticDownTargetLabel = "OPEN DROP";
        }
        return copy;
    }
}

[Flags]
public enum ContextBrainEntryReason { None = 0, Continuation = 1, AbsorptionReversal = 2 }

public sealed class ContextBrainAgreementProposal
{
    public readonly int Direction, Votes;
    public readonly double ReferencePrice, MatchedStopPoints, MatchedTargetPoints;
    public readonly string Rule, InstrumentName, Reasons;
    public readonly DateTime BarTime, OriginTime;
    public bool IsDeferred => OriginTime != BarTime;
    public readonly ContextBrainEntryReason EntryReasons;
    public readonly string EntryContext;

    public ContextBrainAgreementProposal(int direction, int votes, double reference, double stop, double target, string rule, DateTime barTime, string instrumentName, string reasons, ContextBrainEntryReason entryReasons, string entryContext, DateTime? originTime = null)
    {
        Direction = direction;
        Votes = votes;
        ReferencePrice = reference;
        MatchedStopPoints = stop;
        MatchedTargetPoints = target;
        Rule = rule;
        BarTime = barTime;
        OriginTime = originTime ?? barTime;
        InstrumentName = instrumentName;
        Reasons = reasons;
        EntryReasons = entryReasons;
        EntryContext = entryContext;
    }
}

public static class ContextBrainAgreementFeed
{
    public static event Action<ChartControl, ContextBrainAgreementProposal> Proposed;

    internal static void Publish(ChartControl chart, ContextBrainAgreementProposal signal)
    {
        if (chart != null) Proposed?.Invoke(chart, signal);
    }
}

public static class OrderFlowContextBus
{
    private static readonly ConcurrentDictionary<string, ContextBrainSnapshot> _bus
        = new ConcurrentDictionary<string, ContextBrainSnapshot>(StringComparer.OrdinalIgnoreCase);

    public static void Publish(string instrumentFullName, ContextBrainSnapshot snapshot)
    {
        if (!string.IsNullOrEmpty(instrumentFullName) && snapshot != null)
            _bus[instrumentFullName] = snapshot;
    }

    public static ContextBrainSnapshot GetLatest(string instrumentFullName)
    {
        ContextBrainSnapshot snap = null;
        return (!string.IsNullOrEmpty(instrumentFullName) && _bus.TryGetValue(instrumentFullName, out snap)) ? snap : null;
    }

    public static void Clear(string instrumentFullName)
    {
        ContextBrainSnapshot ignored;
        if (!string.IsNullOrEmpty(instrumentFullName)) _bus.TryRemove(instrumentFullName, out ignored);
    }
}

namespace NinjaTrader.NinjaScript.Indicators
{
    [Description("Unified Context & Deep L2 Brain v6: Live Depth Shading, ATAS Full DOM, Stop Run Logic & Stop Profile, 800ms Reload Iceberg, Zone Reactions & Auto 50% Retest.")]
    public class OrderFlowContextBrain : Indicator
    {
        public override string DisplayName => Name;

        #region Internal Helper Models
        private enum MarkerKind
        {
            Sweep, Bos, Choch, EarlyAbsorption, Iceberg, AggressiveSweep, Retest50Entry, ZoneReaction, StopRun, HeatmapWallAbsorb, HeatmapWallPull
        }

        private class ChartMarker
        {
            public int BarIdx;
            public double Price;
            public bool IsBull, IsStar;
            public MarkerKind Kind;
            public string CustomTag;
        }

        private class PersistentZone
        {
            public int StartBarIdx, EndBarIdx, TestCount, LastReactionBarIdx;
            public double TopPrice, BottomPrice;
            public bool IsBull, IsFilled, IsIceberg;
            public int FirstTouchBar = -1, HoldBar = -1;
            public string BaseLabel;
        }

        private class StackedImbalanceZone
        {
            public int StartBarIdx, EndBarIdx = -1;
            public double BottomPrice, TopPrice;
            public bool IsBull;
            public int FirstTouchBar = -1, HoldBar = -1;

            public bool Update(int bar, double low, double high, double close)
            {
                if (bar <= StartBarIdx) return false;
                UpdateZoneTest(bar, low, high, close, BottomPrice, TopPrice, IsBull, ref FirstTouchBar, ref HoldBar);
                if (FirstTouchBar < 0 || !(IsBull ? close < BottomPrice : close > TopPrice)) return false;
                EndBarIdx = bar;
                return true;
            }
        }

        private class SessionVolumeProfile
        {
            public int StartBar, EndBar;
            public double Poc, Vah, Val;
            public KeyValuePair<long, long>[] Volume;
            public Dictionary<long, long> Delta;
        }

        private class MtfProfileBucket
        {
            public string Tf, BucketId;
            public int StartBar, EndBar;
            public long StartMs, EndMs;
            public bool IsDeveloping;
            public double Poc, Vah, Val;
            public long TotalVolume, NetDelta;
            public KeyValuePair<long, long>[] Volume;
            public Dictionary<long, long> Delta;
        }

        private class MtfActiveBucket
        {
            public string Tf, BucketId;
            public int StartBar, EndBar;
            public long StartMs, EndMs;
            public readonly Dictionary<long, long> Vol = new Dictionary<long, long>();
            public readonly Dictionary<long, long> Delta = new Dictionary<long, long>();
            public double Poc, Vah, Val;
            public long TotalVolume, NetDelta;
        }

        private class MtfVirginPoc
        {
            public string Tf, BucketId;
            public double Price;
            public int StartBar, FilledBar;
            public bool IsVirgin;
        }

        private struct DepthMove
        {
            public DateTime Time;
            public long PriceTick, Quantity;
            public bool IsBid, CoverageChange;
        }

        private class DepthSummary
        {
            public long BidAdded, BidReduced, AskAdded, AskReduced;
            public int CoverageChanges;
        }

        [Flags]
        private enum AuditLevels
        {
            None = 0, Absorption = 1, Stack = 2, Retest50 = 4, Effort = 8, NearestHvn = 16,
            SessionVwap = 32, VwapBand = 64, SessionPoc = 128, SessionVah = 256, SessionVal = 512,
            PriorPoc = 1024, PriorVah = 2048, PriorVal = 4096
        }

        private struct ContextAuditRow
        {
            public DateTime Time;
            public int Bar, Bias, EffortScore;
            public double Close;
            public AuditLevels Nearby, Touched;
            public bool DepthSampled;
            public string BullSources, BearSources, Events;
        }

        private sealed class TapeBar
        {
            public int Bar, Session, Streak, Direction, Observed;
            public DateTime Time;
            public long Trades, Volume, Delta;
            public double? Seconds, TradesPerSecond, ContractsPerSecond, DeltaPerSecond, Ratio;
            public double DeltaPct, BodyTicks, RangeTicks, Close, Favorable, Adverse, MaxUpTicks, MaxDownTicks;
            public double? PhaseRatio, Acceleration, TicksPerHundredContracts;
            public int StallReclaimDirection;
            public string Response, FirstBarrier;
            public bool Fast;
            public int EffortScore;
            public bool DepthSampled;
            public string Context;
        }

        private class BarReview
        {
            public int Bar, Signal, RawSignal, SessionStart, ReclaimDirection;
            public DateTime Time;
            public long Delta, BuyAtLevel, SellAtLevel;
            public double Level, Open, Low, High, Close, MoveTicks, Poc, PriorBid, PriorAsk, BestBid, BestAsk;
            public long BarVolume, BarTrades;
            public double CumulativeDelta, SessionIbHigh, SessionIbLow;
            public double VolumeBefore, PriceVolumeBefore, AccVolume, AccPriceVolume;
            public string Events, Zone, Read, Auction, EffortLabel;
            public string ExperimentalBboStatus, ExperimentalBboSource;
            public double ExperimentalBboMidTicks, ExperimentalBboImbalance;
            public BrainStripBar DirectionStrip;
            public int LiquidityBias;
            public string BidWallAnalysis, AskWallAnalysis, NextLevelAnalysis, AgreementLifecycle;
            public double NextAbove, NextBelow, NextPreferred;
            public string NextAboveSource, NextBelowSource;
            public ContextBrainAgreementProposal AgreementProposal;
            public (double BreakWatch, double AbsWatch, double BreakConfirm, double AbsConfirm) LongLinks, ShortLinks;
            public ContextBrainEntryReason LongEntryReasons, ShortEntryReasons;
            public string LongEntryContext, ShortEntryContext;
            public int AgreementVotes;
            public bool AgreementKnownL2Wall;
            public double AgreementEntry, AgreementStop, AgreementTarget;
            public string AgreementWinner, AgreementMatches;
            public int EffortScore, EffortCvd;
            public double EffortEma;
            public long LowerProfileDelta, UpperProfileDelta;
            public TapeBar Tape;
            public string SessionPhase, SessionPhaseStart;
            public string DeltaResponse, FollowEvent, FollowResult;
            public int FollowDirection, AuditBias;
            public DeepEffortsEngine.CandidateAudit BullAudit, BearAudit;
            public double FollowLow, FollowHigh, FavorableTicks, AdverseTicks;
            public double SessionVah, SessionVal, SessionVwap, SessionVwapDeviation;
            public bool DepthValid;
            public Dictionary<long, DepthSummary> Depth;
            public long LowTick;
            public double? ReclaimFollowThrough;
            public long HeavyAsk, HeavyBid, HeavyAskTick, HeavyBidTick, HvnPeak;
            public double HvnLow, HvnHigh;
            public bool HvnTouched;
            public string MtfBullHits, MtfBearHits;
            public int MtfScoreDelta;
        }

        private class Retest50Zone
        {
            public int StartBarIdx, EndBarIdx;
            public double OriginPrice, ExtremePrice, Mid50Price, ZoneTop, ZoneBottom;
            public bool IsBull, IsBosLeg, IsTapped, HasOfConfluence, IsInvalidated, IsFrozen;
        }

        private class HistoricalPocLine
        {
            public int StartBarIdx, EndBarIdx;
            public double Price;
            public bool IsVirgin, IsFilled;
        }

        private class DomLadderVisual
        {
            public double Price;
            public long Size;
            public bool IsBid, IsMajorWall, IsPrimaryTarget;
            public float NormWidth;
        }

        private class SwingPoint { public int BarIdx; public double Price; public bool Broken; }
        private class DomRow     { public double Price; public long Volume; }

        private class TrackedWall
        {
            public long TickKey, CurrentSize, PeakSize, ExecutedAtPrice, ReloadedContracts;
            public double Price;
            public int ReloadCount;
            public DateTime FirstSeenTime, LastSeenTime, LastTradeTime;
            public bool IsBid, IsInLiveBook, SawDepletion, IcebergFlagged, AbsorbFlagged;
        }

        private class TapeBurstItem  { public DateTime Time; public double Price; public long Volume; public int Side; }
        private class AlgoWaveEvent  { public DateTime Time; public int Dir; }
        private class RecentTick8s   { public DateTime Time; public long TickKey; }

        private class StopBurstTracker
        {
            public bool Active, IsBuy;
            public long StartTick, ExtremeTick, TotalVol;
            public DateTime LastTime;
            public bool BrokeExtreme;
            public readonly HashSet<long> ClearedTicks = new HashSet<long>();
            public readonly Dictionary<long, long> VolByTick = new Dictionary<long, long>();

            public void Reset()
            {
                Active = false; BrokeExtreme = false; TotalVol = 0;
                StartTick = 0; ExtremeTick = 0; LastTime = DateTime.MinValue;
                ClearedTicks.Clear(); VolByTick.Clear();
            }
        }
        #endregion

        #region State Variables
        private readonly Dictionary<long, long> _volProfile         = new Dictionary<long, long>();
        private readonly Dictionary<long, long> _deltaProfile       = new Dictionary<long, long>();
        private readonly Dictionary<long, HashSet<int>> _tpoProfile = new Dictionary<long, HashSet<int>>();
        private readonly Queue<double> _recentSessionRanges         = new Queue<double>();
        private readonly Queue<double> _tapeRates = new Queue<double>();
        private readonly List<TapeBar> _tapeJournal = new List<TapeBar>();

        private readonly Queue<double> _recentBarSecs               = new Queue<double>();
        private readonly Queue<double> _recentBarVols               = new Queue<double>();

        // Thread-safe Visual Collections (NEVER nested inside _bookLock!)
        private readonly object _visualLock                               = new object();
        private readonly List<ChartMarker> _chartMarkers                  = new List<ChartMarker>();
        private readonly List<PersistentZone> _saturationZones            = new List<PersistentZone>();
        private readonly List<PersistentZone> _closedSaturationZones      = new List<PersistentZone>();
        private readonly List<StackedImbalanceZone> _activeImbalanceZones  = new List<StackedImbalanceZone>();
        private readonly List<StackedImbalanceZone> _closedImbalanceZones  = new List<StackedImbalanceZone>();
        private readonly List<SessionVolumeProfile> _closedVolumeProfiles = new List<SessionVolumeProfile>();
        private SessionVolumeProfile _currentVolumeProfile;
        private readonly List<MtfProfileBucket> _mtfClosedProfiles = new List<MtfProfileBucket>();
        private readonly Dictionary<string, MtfActiveBucket> _mtfActiveBuckets = new Dictionary<string, MtfActiveBucket>(StringComparer.OrdinalIgnoreCase);
        private readonly List<MtfVirginPoc> _mtfVirginPocs = new List<MtfVirginPoc>();
        private readonly Dictionary<int, BarReview> _reviews = new Dictionary<int, BarReview>();
        private volatile BarReview _latestReview;
        private readonly Queue<DepthMove> _reviewDepthEvents = new Queue<DepthMove>();
        private DateTime _reviewDepthOverflow;
        private readonly Dictionary<long, long> _overnightVolume = new Dictionary<long, long>();
        private readonly Dictionary<long, long> _newYorkVolume = new Dictionary<long, long>();
        private DateTime _profileDate;
        private TimeZoneInfo _newYorkZone, _cairoZone, _londonZone, _tokyoZone;
        private double _reviewCumVolume, _reviewCumPV;
        private int _nyAnchorBar = -1, _chochAnchorBar = -1, _manualAnchorBar = -1;
        private bool _hudRenderFault;
        private bool _chartHandlersAttached;
        private AtasHvnStudy _atasHvnStudy;
        private OrderFlowSniperEngine _deepEfforts;
        private volatile OrderFlowSniperEngine.EffortZoneItem[] _effortZones = Array.Empty<OrderFlowSniperEngine.EffortZoneItem>();
        private volatile BarReview _lastEffortSignal;
        private readonly List<DeepEffortsEngine.CvdAuditEvent> _cvdJournal = new List<DeepEffortsEngine.CvdAuditEvent>();
        private struct WireAuditRow
        {
            public long Sequence;
            public DateTime MarketTime, ReceivedUtc;
            public int Bar, Position;
            public string Kind, Side, Operation, Text, Detail;
            public double Price, Bid, Ask;
            public long Volume, BidContracts, AskContracts;
        }

        private System.Collections.Concurrent.BlockingCollection<WireAuditRow> _wireAuditQueue;
        private System.Threading.Tasks.Task _wireAuditWorker;
        private string _auditStem, _lastHudAuditKey;
        private DateTime _wireCaptureStartedUtc;
        private long _wireSequence, _wireDropped, _wireWritten, _wireTrades, _wireDepth, _wireQuotes, _wireBarCloses, _wireFootprint;
        private int _wireFirstBar;
        private bool _wirePlayback;

        private readonly System.Collections.Concurrent.ConcurrentQueue<(int Bar, string Source, ContextBrainSnapshot Snapshot)>
            _snapshotJournal = new System.Collections.Concurrent.ConcurrentQueue<(int, string, ContextBrainSnapshot)>();
        private readonly List<(DateTime Time, ChartMarker Marker)> _markerJournal = new List<(DateTime, ChartMarker)>();
        private readonly List<BarReview> _fullBarJournal = new List<BarReview>();
        private readonly List<(int Bar, string Type, int Start, int End, int Direction, double Low, double High, string State)>
            _zoneJournal = new List<(int, string, int, int, int, double, double, string)>();

        private readonly List<ContextAuditRow> _contextJournal = new List<ContextAuditRow>();
        private readonly List<BarReview> _candidateJournal = new List<BarReview>();
        private AtasHeavyAbsorptionStudy _atasAbsorptionStudy;
        private Series<double> _analyticalSignal;
        private readonly List<Retest50Zone> _retest50Zones                = new List<Retest50Zone>();
        private readonly List<HistoricalPocLine> _pocHistory              = new List<HistoricalPocLine>();
        private readonly Dictionary<long, long> _stopProfileBuy           = new Dictionary<long, long>();
        private readonly Dictionary<long, long> _stopProfileSell          = new Dictionary<long, long>();

        private int _currentBarIdx, _sessionStartBarIdx;
        private double _sessionOpen, _sessionHigh, _sessionLow, _sessionPoc, _sessionVah, _sessionVal;
        private double _priorPoc, _priorVah, _priorVal, _priorClose;
        private bool _ibActive, _ibCompleted;
        private DateTime _ibStartTime;
        private double _ibHigh, _ibLow, _poorHigh, _poorLow;
        private string _profileShape = "FORMING";

        private int _barsAcceptedAboveVah, _barsAcceptedBelowVal, _barsWasAboveVah, _barsWasBelowVal;
        private int _barsSinceSessionHigh, _barsSinceSessionLow;
        private bool _isMicroBalance;

        private double _vwapSumPV, _vwapSumV, _vwapSumP2V, _vwapVal, _vwapStd1, _sessionSecSum;
        private int _sessionBarCount;
        private bool _isPositiveGex = true;

        private Series<double> _cvdClose;
        private int _cvdFreightTrainState;
        private int _earlyAbsDir, _earlyAbsDecayBars;
        private double _earlyAbsPrice;
        private string _earlyAbsText = string.Empty;

        private int _lastZoneRxnDir, _zoneRxnDecayBars, _setupBannerDecayBars;
        private double _lastZoneRxnPx;
        private bool _lastZoneRxnStar;
        private string _activeSetupBanner = string.Empty;

        private readonly List<SwingPoint> _swingHighs = new List<SwingPoint>();
        private readonly List<SwingPoint> _swingLows  = new List<SwingPoint>();
        private int _structureTrend, _consecBosCount, _lastStructureEvent;
        private string _lastStructureTag = "NEUTRAL";

        // Deep L2, ATAS DOM, Stop Run & Algo Radar
        private readonly object _bookLock = new object();
        private readonly object _depthAnalysisLock = new object();
        private readonly List<DomRow> _liveBids = new List<DomRow>(1024);
        private readonly List<DomRow> _liveAsks = new List<DomRow>(1024);
        private readonly Dictionary<long, TrackedWall> _wallMemory = new Dictionary<long, TrackedWall>();
        private readonly Dictionary<long, long> _recentTradedByTick = new Dictionary<long, long>();
        private readonly Queue<TapeBurstItem> _tapeBurstWindow = new Queue<TapeBurstItem>();
        private readonly Queue<AlgoWaveEvent> _algoWaves = new Queue<AlgoWaveEvent>();
        private readonly Queue<RecentTick8s> _recentTicks8s = new Queue<RecentTick8s>();
        private readonly StopBurstTracker _stopBurst = new StopBurstTracker();
        private readonly Queue<(DateTime MarketTime, int Direction)> _pendingStopRuns = new Queue<(DateTime, int)>();
        private SessionIterator _stopRunSessionIterator;
        private DateTime _stopRunSessionBegin = DateTime.MinValue;

        private double _bestBidPrice, _bestAskPrice, _lastPrice;
        private long _depthEventCount, _prevNearBidVol, _prevNearAskVol, _nearBidFlowDelta, _nearAskFlowDelta;
        private DateTime _lastMarketTime = DateTime.MinValue, _lastL2AnalysisUtc = DateTime.MinValue;
        private DateTime _lastBidDepthTime, _lastAskDepthTime;
        private DateTime _lastDeltaWindowTime = DateTime.MinValue, _lastSweepTriggerTime = DateTime.MinValue;
        private DateTime _lastAlgoWaveTime = DateTime.MinValue, _lastStopRunTime = DateTime.MinValue;
        private bool _bookDirty;

        private L2OrderFlowEventType _activeL2EventType = L2OrderFlowEventType.None;
        private double _activeL2EventPrice;
        private string _activeL2EventText = string.Empty;
        private DateTime _l2EventExpiry = DateTime.MinValue;

        private int _algoPressureDir, _algoWaveCount;
        private string _algoRadarText = "ALGOS: NEUTRAL";

        private volatile ContextBrainSnapshot _snapshot = new ContextBrainSnapshot
        {
            Regime = ContextBrainRegime.Calibrating, RegimeLabel = "CALIBRATING", ActionBadge = "WAIT",
            ActionDetail = "Building Session Profile...", ProfileShape = "FORMING", LastStructureTag = "NEUTRAL",
            AlgoRadarText = "ALGOS: NEUTRAL", BullProbPct = 50.0, BearProbPct = 50.0, AllowedDirection = 2, RecommendedProfile = 2
        };

        private volatile List<DomLadderVisual> _atasDomLadder = new List<DomLadderVisual>();
        private Series<double> _regimeSeries, _allowedDirSeries, _structureSeries, _earlyAbsSeries, _retest50SignalSeries, _zoneReactionSeries, _stopRunSeries;
        private NinjaTrader.Gui.Tools.SimpleFont _titleFont, _valFont, _monoFont, _microFont, _badgeFont;
        private ChartControl _hudChart;
        private System.Windows.Controls.Image _absorptionOverlay;
        private DrawingGroup _absorptionDrawing;
        private bool _absorptionOverlayQueued;
        private static readonly Typeface AbsorptionTypeface = new Typeface(new FontFamily("Segoe UI"),
            FontStyles.Normal, FontWeights.Bold, FontStretches.Normal);
        private System.Windows.Controls.Image _hudImage;
        private System.Windows.Controls.Grid _hudOverlay;
        private TranslateTransform _hudOffset;
        private System.Windows.Media.Imaging.WriteableBitmap _hudPixels;
        private SharpDX.WIC.ImagingFactory _hudImagingFactory;
        private SharpDX.WIC.Bitmap _hudBitmap;
        private SharpDX.Direct2D1.Factory _hudFactory;
        private WicRenderTarget _hudTarget;
        private ContextBrainSnapshot _renderedHudSnapshot;
        private int _hudUpdateQueued;
        #endregion

        #region Safe Public Series & Method Accessors
        [Browsable(false)] [XmlIgnore] public Series<double> RegimeSeries          { get { return _regimeSeries; } }
        [Browsable(false)] [XmlIgnore] public Series<double> AllowedDirection      { get { return _allowedDirSeries; } }
        [Browsable(false)] [XmlIgnore] public Series<double> OfStructureSignal     { get { return _structureSeries; } }
        [Browsable(false)] [XmlIgnore] public Series<double> EarlyAbsorptionSignal { get { return _earlyAbsSeries; } }
        [Browsable(false)] [XmlIgnore] public Series<double> Retest50EntrySignal   { get { return _retest50SignalSeries; } }
        [Browsable(false)] [XmlIgnore] public Series<double> ZoneReactionSignal    { get { return _zoneReactionSeries; } }

        // +1 buy burst, -1 sell burst, 0 no eligible burst. Live and Market Replay only.
        [Browsable(false)] [XmlIgnore]
        public Series<double> StopRunSignal
        {
            get { Update(); return _stopRunSeries; }
        }

        public ContextBrainSnapshot GetLiveSnapshot() { return _snapshot; }

        // Closed-bar observation: +1/-1 zone response, +2/-2 directional break.
        [Browsable(false)] [XmlIgnore]
        public Series<double> AnalyticalSignal { get { Update(); return _analyticalSignal; } }
        #endregion

        #region User Parameters (Organized with Master ON/OFF Toggles at Top)
        [Display(Name = "Display Mode", Order = 0, GroupName = "0. Chart Display")]
        public ContextBrainDisplayMode DisplayMode { get; set; }

        [Display(Name = "Show Stacked Imbalance", Order = 0, GroupName = "Stacked Imbalance")]
        public bool ShowStackedImbalance { get; set; }

        [Range(1.01, 100.0)]
        [Display(Name = "Imbalance Ratio", Description = "Dominant volume divided by opposing diagonal volume. 3.0 means 300%.", Order = 0, GroupName = "Stacked Imbalance Detection")]
        public double StackedImbalanceRatio { get; set; }

        [Range(2, 100)]
        [Display(Name = "Consecutive Levels", Order = 1, GroupName = "Stacked Imbalance Detection")]
        public int StackedImbalanceMinLevels { get; set; }

        [Range(1, int.MaxValue)]
        [Display(Name = "Minimum Dominant Volume", Description = "Minimum executed contracts on the dominant side at each level.", Order = 2, GroupName = "Stacked Imbalance Detection")]
        public int StackedImbalanceMinVolume { get; set; }

        [Range(0, int.MaxValue)]
        [Display(Name = "Minimum Diagonal Difference", Description = "Minimum difference in contracts between each diagonal pair.", Order = 3, GroupName = "Stacked Imbalance Detection")]
        public int StackedImbalanceMinDifference { get; set; }

        [Display(Name = "Ignore Zero Opposing Volume", Description = "When off, zero opposing volume counts as one contract for the ratio only.", Order = 4, GroupName = "Stacked Imbalance Detection")]
        public bool StackedImbalanceIgnoreZero { get; set; }

        [Display(Name = "Drawing Style", Order = 1, GroupName = "Stacked Imbalance")]
        public ContextBrainImbalanceStyle StackedImbalanceStyle { get; set; }

        [Range(0, 50)]
        [Display(Name = "Active Zones per Side", Description = "Show this many recent zones per side. 0 hides active zones.", Order = 2, GroupName = "Stacked Imbalance")]
        public int StackedImbalanceActiveLimit { get; set; }

        [Range(0, 50)]
        [Display(Name = "Completed Zones per Side", Description = "Show this many recently broken zones per side. 0 hides completed zones.", Order = 3, GroupName = "Stacked Imbalance")]
        public int StackedImbalanceCompletedLimit { get; set; }

        [Range(0, 5000)]
        [Display(Name = "Lookback Bars", Description = "Count back from the rightmost visible bar. 0 considers all visible zones.", Order = 4, GroupName = "Stacked Imbalance")]
        public int StackedImbalanceLookbackBars { get; set; }

        [Range(5, 100)]
        [Display(Name = "Opacity (%)", Order = 5, GroupName = "Stacked Imbalance")]
        public int StackedImbalanceOpacity { get; set; }

        [Display(Name = "Show Retest and Hold Dots", Order = 6, GroupName = "Stacked Imbalance")]
        public bool ShowStackedImbalanceMilestones { get; set; }

        [Display(Name = "Show Session Volume Profiles", Order = 2, GroupName = "0. Chart Display")]
        public bool ShowSessionVolumeProfiles { get; set; }

        [Display(Name = "Show Session Delta Profile", Order = 12, GroupName = "0. Chart Display")]
        public bool ShowSessionDeltaProfile { get; set; }

        [Display(Name = "Use Delta Profile Confirmation", Order = 9, GroupName = "Deep Efforts")]
        public bool UseEffortDeltaProfile { get; set; }

        [Display(Name = "Show Developing POC", Order = 3, GroupName = "0. Chart Display")]
        public bool ShowDevelopingPoc { get; set; }

        [Display(Name = "Enable Multi-TF Profiles", Order = 0, GroupName = "Multi-Timeframe Profiles")]
        public bool EnableMultiTfProfiles { get; set; }

        [Display(Name = "Show Multi-TF Profiles", Order = 1, GroupName = "Multi-Timeframe Profiles")]
        public bool ShowMultiTfProfiles { get; set; }

        [Display(Name = "Multi-TF Timeframes", Description = "Comma-separated timeframes: 15m,30m,1h,4h,ETH,RTH,SESSION", Order = 2, GroupName = "Multi-Timeframe Profiles")]
        public string MultiTfTimeframes { get; set; }

        [Display(Name = "Session Profile Split Mode", Description = "ETH_RTH or FULL", Order = 3, GroupName = "Multi-Timeframe Profiles")]
        public string SessionProfileSplitMode { get; set; }

        [Display(Name = "Use Multi-TF Profile Scoring", Description = "Include multi-timeframe POC, VAH, VAL, and Virgin POC proximity in BRAIN signal scoring.", Order = 4, GroupName = "Multi-Timeframe Profiles")]
        public bool UseMultiTfProfileScoring { get; set; }

        [Range(1, 40)]
        [Display(Name = "Multi-TF Proximity (Ticks)", Order = 5, GroupName = "Multi-Timeframe Profiles")]
        public int MultiTfProximityTicks { get; set; }

        [Display(Name = "Multi-TF Scoring Timeframes", Description = "Comma-separated timeframes used for BRAIN signal scoring.", Order = 6, GroupName = "Multi-Timeframe Profiles")]
        public string MultiTfScoringTimeframes { get; set; }

        [Range(0, 5)]
        [Display(Name = "Multi-TF Vote Weight", Description = "Agreement vote bonus when multi-timeframe profile confluence aligns.", Order = 7, GroupName = "Multi-Timeframe Profiles")]
        public int MultiTfVoteWeight { get; set; }

        [Display(Name = "Anchored VWAP", Order = 4, GroupName = "0. Chart Display")]
        public ContextBrainVwapAnchor VwapAnchor { get; set; }

        [Display(Name = "Show DOM Add/Reduce", Order = 5, GroupName = "0. Chart Display")]
        public bool ShowDomChanges { get; set; }

        [Display(Name = "Save Review Journal on Close", Order = 7, GroupName = "0. Chart Display")]
        public bool SaveReviewJournal { get; set; }

        [Display(Name = "Compact Playback Report Only", Order = 10, GroupName = "0. Chart Display",
            Description = "Save bar research, agreement rules, settings and candidate outcomes without duplicating Playback market events.")]
        public bool CompactPlaybackReportOnly { get; set; } = true;

        private bool _compactPlaybackReport;

        [Display(Name = "Fast Playback - Hide Brain Graphics", Order = 6, GroupName = "0. Chart Display",
            Description = "Hide Brain chart graphics during Playback while continuing calculations and enabled journals.")]
        public bool HideGraphicsDuringPlayback { get; set; }

        private bool SkipPlaybackGraphics => HideGraphicsDuringPlayback && Connection.PlaybackConnection != null;

        [Display(Name = "Show Session Phase", Order = 0, GroupName = "Session Context")]
        public bool ShowSessionContext { get; set; }

        [Display(Name = "Mark Session Phase Starts", Order = 1, GroupName = "Session Context")]
        public bool ShowSessionPhaseMarkers { get; set; }

        [Display(Name = "Enable Speed of Tape", Order = 0, GroupName = "Speed of Tape")]
        public bool EnableTapeSpeed { get; set; }

        [Display(Name = "Show Tape Glow", Order = 1, GroupName = "Speed of Tape")]
        public bool ShowTapeSpeedMarkers { get; set; }

        [Display(Name = "Rate Metric", Order = 2, GroupName = "Speed of Tape")]
        public ContextBrainTapeMetric TapeRateMetric { get; set; }

        [Range(5, 200)]
        [Display(Name = "Baseline Bars", Order = 3, GroupName = "Speed of Tape")]
        public int TapeBaselineBars { get; set; }

        [Range(1.1, 10)]
        [Display(Name = "Fast Rate Multiplier", Order = 4, GroupName = "Speed of Tape")]
        public double TapeFastMultiplier { get; set; }

        [Range(0, 100)]
        [Display(Name = "Minimum Directional Delta (%)", Order = 5, GroupName = "Speed of Tape")]
        public double TapeMinDeltaPct { get; set; }

        [Display(Name = "Use Tape to Confirm Effort Signals", Order = 6, GroupName = "Speed of Tape")]
        public bool UseEffortTapeSpeed { get; set; }

        [Display(Name = "Enable Deep Efforts", Order = 0, GroupName = "Deep Efforts")]
        public bool UseDeepEfforts { get; set; }

        [Range(1, 10)]
        [Display(Name = "Minimum Score", Order = 1, GroupName = "Deep Efforts")]
        public int DeepEffortsMinScore { get; set; }

        [Display(Name = "Show Effort Zones", Order = 2, GroupName = "Deep Efforts")]
        public bool ShowDeepEffortZones { get; set; }

        [Display(Name = "Show Signal Badges", Order = 3, GroupName = "Deep Efforts")]
        public bool ShowDeepEffortSignals { get; set; }

        [Range(0, 500)]
        [Display(Name = "Visible Effort Zone Limit", Description = "0 shows every Effort zone that intersects the visible chart.", Order = 4, GroupName = "Deep Efforts")]
        public int DeepEffortZoneLimit { get; set; }

        [Display(Name = "Show Effort Zone Borders", Order = 5, GroupName = "Deep Efforts")]
        public bool ShowDeepEffortZoneBorders { get; set; }

        [Display(Name = "Use 50% Retest Zones", Order = 6, GroupName = "Deep Efforts")]
        public bool UseEffortRetest50 { get; set; }

        [Display(Name = "Use VWAP and Bands", Order = 7, GroupName = "Deep Efforts")]
        public bool UseEffortVwap { get; set; }

        [Display(Name = "Use Volume Profile Levels", Order = 8, GroupName = "Deep Efforts")]
        public bool UseEffortProfile { get; set; }

        [Display(Name = "1. Signal Quality Profile", Order = 1, GroupName = "Deep Efforts 1. Strategy Engine")]
        public SniperSignalProfile DeepEffortSignalProfile { get; set; }

        [Display(Name = "2. Engine Execution Mode", Order = 2, GroupName = "Deep Efforts 1. Strategy Engine")]
        public SniperExecutionMode DeepEffortEngineMode { get; set; }

        [Display(Name = "3. Strict Effort Zone Gate", Order = 3, GroupName = "Deep Efforts 1. Strategy Engine")]
        public bool DeepEffortRequireEffortZone { get; set; }

        [Display(Name = "4. Require CVD Divergence Only", Order = 4, GroupName = "Deep Efforts 1. Strategy Engine")]
        public bool DeepEffortRequireCvdDivergence { get; set; }

        [Display(Name = "5. Enable Zone-Origin CVD Div", Description = "Compares the retest candle CVD directly against the candle that created the Effort Zone (works even 300+ bars later)", Order = 5, GroupName = "Deep Efforts 1. Strategy Engine")]
        public bool DeepEffortEnableZoneOriginCvdDiv { get; set; }

        [Range(20, 2000)]
        [Display(Name = "6. Zone-Origin Min CVD Spread", Description = "Minimum cumulative delta difference between Zone Creation and Zone Retest", Order = 6, GroupName = "Deep Efforts 1. Strategy Engine")]
        public int DeepEffortZoneOriginMinCvdSpread { get; set; }

        [Display(Name = "7. Allow A+ Extreme Override (White)", Order = 7, GroupName = "Deep Efforts 1. Strategy Engine")]
        public bool DeepEffortAllowAPlusExtremeOverride { get; set; }

        [Range(1.0, 3.5)]
        [Display(Name = "8. Extreme VWAP StdDev", Order = 8, GroupName = "Deep Efforts 1. Strategy Engine")]
        public double DeepEffortExtremeVwapStdDev { get; set; }

        [Range(0, 15)]
        [Display(Name = "10. Anti-Freight-Train Min Seconds", Order = 10, GroupName = "Deep Efforts 1. Strategy Engine")]
        public int DeepEffortMinFadeBarSeconds { get; set; }

        [Range(0, 12)]
        [Display(Name = "11. Same-Direction Cooldown Bars", Order = 11, GroupName = "Deep Efforts 1. Strategy Engine")]
        public int DeepEffortSameDirCooldownBars { get; set; }

        [Range(0, 12)]
        [Display(Name = "1. Direct Touch Tolerance (Ticks)", Order = 1, GroupName = "Deep Efforts 2. Effort Zones")]
        public int DeepEffortDirectTouchToleranceTicks { get; set; }

        [Range(4, 32)]
        [Display(Name = "2. Front-Run Proximity Window (Ticks)", Order = 2, GroupName = "Deep Efforts 2. Effort Zones")]
        public int DeepEffortFrontRunProximityTicks { get; set; }

        [Range(0, 30)]
        [Display(Name = "3. Min Zone Age for Front-Run (Bars)", Order = 3, GroupName = "Deep Efforts 2. Effort Zones")]
        public int DeepEffortMinAgeForFrontRunBars { get; set; }

        [Range(0, 10)]
        [Display(Name = "4. Sweep Grace Bars After Cut", Order = 4, GroupName = "Deep Efforts 2. Effort Zones")]
        public int DeepEffortSweepGraceBars { get; set; }

        [Range(8, 100)]
        [Display(Name = "5. Max Sweep Overshoot (Ticks)", Order = 5, GroupName = "Deep Efforts 2. Effort Zones")]
        public int DeepEffortMaxSweepOvershootTicks { get; set; }

        [Display(Name = "6. Extend Zones Until Filled", Order = 6, GroupName = "Deep Efforts 2. Effort Zones")]
        public bool DeepEffortExtendZonesInfinitely { get; set; }

        [Display(Name = "8. Show EMA 20 Line", Order = 8, GroupName = "Deep Efforts 2. Effort Zones")]
        public bool DeepEffortShowEma20 { get; set; }

        [Range(10, 2000)]
        [Display(Name = "1. Min Delta Effort", Order = 1, GroupName = "Deep Efforts 3. Footprint Patterns")]
        public int DeepEffortMinDeltaThreshold { get; set; }

        [Range(1.5, 10.0)]
        [Display(Name = "2. Diagonal Imbalance Ratio", Description = "Used when Use Brain Stack Detection is off.", Order = 2, GroupName = "Deep Efforts 3. Footprint Patterns")]
        public double DeepEffortImbalanceRatio { get; set; }

        [Range(0, 25)]
        [Display(Name = "3. Exhaustion Max Volume", Order = 3, GroupName = "Deep Efforts 3. Footprint Patterns")]
        public int DeepEffortExhaustionPrintMax { get; set; }

        [Display(Name = "Enable A: Absorption Trap", Order = 4, GroupName = "Deep Efforts 3. Footprint Patterns")]
        public bool DeepEffortEnableTrap { get; set; }

        [Display(Name = "Enable B: NQ Smart Exhaustion", Order = 5, GroupName = "Deep Efforts 3. Footprint Patterns")]
        public bool DeepEffortEnableExhaustion { get; set; }

        [Display(Name = "Enable C: Brick Wall Wick Absorption", Order = 6, GroupName = "Deep Efforts 3. Footprint Patterns")]
        public bool DeepEffortEnableBrickWall { get; set; }

        [Display(Name = "Enable D: Diagonal Stacked Reversal", Order = 7, GroupName = "Deep Efforts 3. Footprint Patterns")]
        public bool DeepEffortEnableStacked { get; set; }

        [Display(Name = "1. Enable Internal CVD Divergence", Order = 1, GroupName = "Deep Efforts 4. Internal CVD Engine")]
        public bool DeepEffortEnableInternalCvd { get; set; }

        [Range(10, 2000)]
        [Display(Name = "2. Classic Min CVD Spread", Order = 2, GroupName = "Deep Efforts 4. Internal CVD Engine")]
        public int DeepEffortCvdMinSpread { get; set; }

        [Range(40, 5000)]
        [Display(Name = "3. Strong CVD Spread (A+ Bonus)", Order = 3, GroupName = "Deep Efforts 4. Internal CVD Engine")]
        public int DeepEffortCvdStrongSpread { get; set; }

        [Range(10, 150)]
        [Display(Name = "4. Macro Lookback Bars", Order = 4, GroupName = "Deep Efforts 4. Internal CVD Engine")]
        public int DeepEffortCvdMacroLookback { get; set; }

        [Display(Name = "5. Draw CVD Dots on Price Chart", Order = 5, GroupName = "Deep Efforts 4. Internal CVD Engine")]
        public bool DeepEffortShowCvdDots { get; set; }

        [XmlIgnore]
        [Display(Name = "Bullish Zone Color (Ask)", Order = 1, GroupName = "Deep Efforts 5. Visuals & Colors")]
        public Brush DeepEffortAskColor { get; set; }
        [Browsable(false)]
        public string DeepEffortAskColorSerializable { get => Serialize.BrushToString(DeepEffortAskColor); set => DeepEffortAskColor = Serialize.StringToBrush(value); }

        [XmlIgnore]
        [Display(Name = "Bearish Zone Color (Bid)", Order = 2, GroupName = "Deep Efforts 5. Visuals & Colors")]
        public Brush DeepEffortBidColor { get; set; }
        [Browsable(false)]
        public string DeepEffortBidColorSerializable { get => Serialize.BrushToString(DeepEffortBidColor); set => DeepEffortBidColor = Serialize.StringToBrush(value); }

        [Range(0, 100)]
        [Display(Name = "Zone Opacity", Order = 3, GroupName = "Deep Efforts 5. Visuals & Colors")]
        public int DeepEffortZoneOpacity { get; set; }

        [Range(1, 10)]
        [Display(Name = "Zone Border Width", Order = 5, GroupName = "Deep Efforts 5. Visuals & Colors")]
        public int DeepEffortZoneLineWidth { get; set; }

        [XmlIgnore]
        [Display(Name = "Bullish Border Color", Order = 6, GroupName = "Deep Efforts 5. Visuals & Colors")]
        public Brush DeepEffortAskBorderColor { get; set; }
        [Browsable(false)]
        public string DeepEffortAskBorderColorSerializable { get => Serialize.BrushToString(DeepEffortAskBorderColor); set => DeepEffortAskBorderColor = Serialize.StringToBrush(value); }

        [XmlIgnore]
        [Display(Name = "Bearish Border Color", Order = 7, GroupName = "Deep Efforts 5. Visuals & Colors")]
        public Brush DeepEffortBidBorderColor { get; set; }
        [Browsable(false)]
        public string DeepEffortBidBorderColorSerializable { get => Serialize.BrushToString(DeepEffortBidBorderColor); set => DeepEffortBidBorderColor = Serialize.StringToBrush(value); }

        [Display(Name = "Show Confluence Score Tag [x]", Order = 8, GroupName = "Deep Efforts 5. Visuals & Colors")]
        public bool DeepEffortShowScoreLabel { get; set; }

        [Display(Name = "Enable Sound Alerts (A / A+)", Order = 9, GroupName = "Deep Efforts 5. Visuals & Colors")]
        public bool DeepEffortEnableAlerts { get; set; }

        [Range(1, 3)]
        [Display(Name = "1. Custom Min CVD Tier (1=B, 2=A, 3=A+)", Order = 1, GroupName = "Deep Efforts 6. Custom Profile Overrides")]
        public int DeepEffortCustomMinCvdTier { get; set; }

        [Range(30, 1000)]
        [Display(Name = "2. Custom Absorption Min CVD Spread", Order = 2, GroupName = "Deep Efforts 6. Custom Profile Overrides")]
        public int DeepEffortCustomAbsorptionMinCvd { get; set; }

        [Range(1, 50)]
        [Display(Name = "3. Custom Max Zone Touches", Order = 3, GroupName = "Deep Efforts 6. Custom Profile Overrides")]
        public int DeepEffortCustomMaxZoneTouches { get; set; }

        [Display(Name = "4. Custom Use EMA20 Bias Guard", Order = 4, GroupName = "Deep Efforts 6. Custom Profile Overrides")]
        public bool DeepEffortCustomUseEmaBias { get; set; }

        [Display(Name = "5. Custom Strict New-Extreme Cooldown", Order = 5, GroupName = "Deep Efforts 6. Custom Profile Overrides")]
        public bool DeepEffortCustomStrictExtremeCooldown { get; set; }

        [Range(0, 8)]
        [Display(Name = "6. Custom CVD Sync Window (Bars)", Order = 6, GroupName = "Deep Efforts 6. Custom Profile Overrides")]
        public int DeepEffortCustomCvdSyncBars { get; set; }

        [Display(Name = "Use Brain Stack Detection", Order = 8, GroupName = "Deep Efforts 3. Footprint Patterns")]
        public bool DeepEffortUseBrainStackDetection { get; set; }

        [Display(Name = "Integrate ATAS HVN", Order = 0, GroupName = "ATAS Studies")]
        public bool UseAtasHvn { get; set; }

        [Range(1, 10080)]
        [Display(Name = "HVN Profile Minutes", Order = 1, GroupName = "ATAS Studies")]
        public int AtasHvnMinutes { get; set; }

        [Display(Name = "Integrate ATAS Heavy Absorption", Order = 2, GroupName = "ATAS Studies")]
        public bool UseAtasHeavyAbsorption { get; set; }

        [Range(10, 5000)]
        [Display(Name = "Absorption Lookback", Order = 3, GroupName = "ATAS Studies")]
        public int AtasAbsorptionLookback { get; set; }

        [Range(0.5, 20)]
        [Display(Name = "Absorption Standard Deviations", Order = 4, GroupName = "ATAS Studies")]
        public double AtasAbsorptionDeviations { get; set; }

        [Range(0, 1000000000)]
        [Display(Name = "Absorption Minimum Volume", Order = 5, GroupName = "ATAS Studies")]
        public int AtasAbsorptionMinimum { get; set; }

        [Display(Name = "Show HVN Bands", Order = 6, GroupName = "ATAS Studies")]
        public bool ShowAtasHvnBands { get; set; }

        [Display(Name = "Show HVN Period Histograms", Order = 7, GroupName = "ATAS Studies")]
        public bool ShowAtasHvnHistograms { get; set; }

        [Display(Name = "Show Heavy Absorption Bubbles", Order = 8, GroupName = "ATAS Studies")]
        public bool ShowAtasAbsorptionBubbles { get; set; }

        // ==================== 1. MASTER FEATURE TOGGLES ====================
        [NinjaScriptProperty]
        [Display(Name = "01. Show Premium Brain HUD", Order = 1, GroupName = "1. Master Feature Toggles")]
        public bool ShowHud { get; set; }

        [NinjaScriptProperty]
        [Browsable(false)]
        public bool ShowHistoricalHeatmap { get; set; }

        [Display(Name = "Live Depth Shading", Order = 2, GroupName = "1. Master Feature Toggles")]
        public bool ShowLiveDepthShading { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "03. Show ATAS-Style Full Market Depth", Order = 3, GroupName = "1. Master Feature Toggles")]
        public bool ShowAtasFullDom { get; set; }

        [NinjaScriptProperty]
        [Browsable(false)]
        public bool ShowLiquidityMarkers { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "05. Show Persistent Absorption/Iceberg Zones", Order = 5, GroupName = "1. Master Feature Toggles")]
        public bool ShowPersistentZones { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "06. Show Zone Reactions (RXN / ★ RXN)", Order = 6, GroupName = "1. Master Feature Toggles")]
        public bool EnableZoneReactions { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "07. Show Auto 50% Retest (CHoCH)", Order = 7, GroupName = "1. Master Feature Toggles")]
        public bool EnableAuto50Retest { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "08. Also Draw 50% Retest on BOS Legs", Order = 8, GroupName = "1. Master Feature Toggles")]
        public bool Enable50RetestOnBos { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "09. Show Stop Run Cascade Signals (STOP)", Order = 9, GroupName = "1. Master Feature Toggles")]
        public bool ShowStopRuns { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "10. Show Stop Profile Histogram", Description = "Plots cumulative executed Stop Run clusters by price on the left edge", Order = 10, GroupName = "1. Master Feature Toggles")]
        public bool ShowStopProfile { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "11. Show Iceberg Reload Pills (40+ B/S)", Order = 11, GroupName = "1. Master Feature Toggles")]
        public bool ShowIcebergs { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "12. Show Wall Absorb & Spoof-Pull Marks", Order = 12, GroupName = "1. Master Feature Toggles")]
        public bool ShowHeatmapEvents { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "13. Show Historical Extended POCs & VA", Order = 13, GroupName = "1. Master Feature Toggles")]
        public bool ShowHistoricalLevels { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "14. Show CHoCH / BOS Glass Pills", Order = 14, GroupName = "1. Master Feature Toggles")]
        public bool ShowChochBosPills { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "15. Show OF-Sweep Vector Icons (⚡)", Order = 15, GroupName = "1. Master Feature Toggles")]
        public bool ShowSweepIcons { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "16. Show Agg Sweep Chevrons (Default OFF)", Order = 16, GroupName = "1. Master Feature Toggles")]
        public bool ShowAggSweepChevrons { get; set; }

        // ==================== 2. HEATMAP & DOM APPEARANCE ====================
        [NinjaScriptProperty]
        [Browsable(false)]
        public HeatmapVisualStyle HeatmapStyle { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "2. Render Behind Candles (ZOrder -1)", Description = "Places zones cleanly BEHIND candles, BB, VWAP & footprint", Order = 2, GroupName = "2. Heatmap & DOM Style")]
        public bool RenderBehindCandles { get; set; }

        [NinjaScriptProperty]
        [Browsable(false)]
        public bool AutoPercentileCutoff { get; set; }

        [Range(30.0, 95.0)] [NinjaScriptProperty]
        [Browsable(false)]
        public double LowerCutoffPercentile { get; set; }

        [Range(85.0, 99.5)] [NinjaScriptProperty]
        [Browsable(false)]
        public double UpperCutoffPercentile { get; set; }

        [NinjaScriptProperty]
        [Browsable(false)]
        public bool EnableGaussianSmoothing { get; set; }

        [Range(20, 100)] [NinjaScriptProperty]
        [Browsable(false)]
        public int HeatmapOpacityPct { get; set; }

        [Range(40, 400)] [NinjaScriptProperty]
        [Display(Name = "8. Live DOM Band (Ticks +/-)", Order = 8, GroupName = "2. Heatmap & DOM Style")]
        public int HeatmapRangeTicks { get; set; }

        [Range(40, 160)] [NinjaScriptProperty]
        [Display(Name = "9. ATAS DOM Max Width (Px)", Order = 9, GroupName = "2. Heatmap & DOM Style")]
        public int AtasDomMaxWidthPx { get; set; }

        [Range(1, 10)] [NinjaScriptProperty]
        [Browsable(false)]
        public int MaxLiquidityMarkers { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "11. HUD Corner Position", Order = 11, GroupName = "2. Heatmap & DOM Style")]
        public ContextBrainHudCorner HudCorner { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "12. Performance Mode (Lower CPU)", Order = 12, GroupName = "2. Heatmap & DOM Style")]
        public bool PerformanceMode { get; set; }

        [NinjaScriptProperty]
        [Browsable(false)]
        public bool EnableHeatmapDiskCache { get; set; }

        // ==================== 3. REGIME, STRUCTURE & ABSORPTION ====================
        [Range(0, 235959)] [NinjaScriptProperty]
        [Display(Name = "1. NY Open Time for IB (HHmmss)", Order = 1, GroupName = "3. Regime & Order Flow")]
        public int NyOpenTimeHHmmss { get; set; }

        [Range(50.0, 90.0)] [NinjaScriptProperty]
        [Display(Name = "2. Value Area Percent (%)", Order = 2, GroupName = "3. Regime & Order Flow")]
        public double ValueAreaPercent { get; set; }

        [Range(5, 20)] [NinjaScriptProperty]
        [Display(Name = "3. Micro-Balance Lookback (Bars)", Order = 3, GroupName = "3. Regime & Order Flow")]
        public int MicroBalanceLookback { get; set; }

        [Range(20.0, 100.0)] [NinjaScriptProperty]
        [Display(Name = "4. Micro-Balance Max Span (Pts)", Order = 4, GroupName = "3. Regime & Order Flow")]
        public double MicroBalanceMaxPts { get; set; }

        [Range(6.0, 40.0)] [NinjaScriptProperty]
        [Display(Name = "5. Min Impulse Leg for 50% Retest (Pts)", Order = 5, GroupName = "3. Regime & Order Flow")]
        public double MinChochImpulsePts { get; set; }

        [Range(1.1, 4.0)] [NinjaScriptProperty]
        [Display(Name = "6. Absorption Volume Multiplier (xAvg)", Order = 6, GroupName = "3. Regime & Order Flow")]
        public double AbsorptionVolMultiplier { get; set; }

        [Range(15.0, 60.0)] [NinjaScriptProperty]
        [Display(Name = "7. Extreme Cluster Concentration (%)", Order = 7, GroupName = "3. Regime & Order Flow")]
        public double AbsorptionClusterPct { get; set; }

        [Range(2, 12)] [NinjaScriptProperty]
        [Display(Name = "8. CVD Stall Lookback (Bars)", Order = 8, GroupName = "3. Regime & Order Flow")]
        public int AbsorptionCvdLookback { get; set; }

        [Range(2, 8)] [NinjaScriptProperty]
        [Display(Name = "9. Swing Pivot Strength (Bars)", Order = 9, GroupName = "3. Regime & Order Flow")]
        public int SwingStrength { get; set; }

        [Range(20, 800)] [NinjaScriptProperty]
        [Display(Name = "10. Min Delta for OF-CHoCH/BOS", Order = 10, GroupName = "3. Regime & Order Flow")]
        public int MinBosDelta { get; set; }

        [Range(100, 2500)] [NinjaScriptProperty]
        [Display(Name = "11. CVD Freight Train Surge", Order = 11, GroupName = "3. Regime & Order Flow")]
        public int CvdFreightTrainSurge { get; set; }

        // ==================== 4. L2 CLASSIFIER THRESHOLDS (NQ) ====================
        [Range(40, 2000)] [NinjaScriptProperty]
        [Display(Name = "1. Max L2 Scan Range (Ticks)", Order = 1, GroupName = "4. L2 Classifier Thresholds")]
        public int MaxL2ScanTicks { get; set; }

        [Range(5, 200)] [NinjaScriptProperty]
        [Display(Name = "2. Major Wall Floor (Contracts)", Order = 2, GroupName = "4. L2 Classifier Thresholds")]
        public int AdaptiveWallFloor { get; set; }

        [Range(1.5, 6.0)] [NinjaScriptProperty]
        [Display(Name = "3. Adaptive Wall Multiplier (xAvg)", Order = 3, GroupName = "4. L2 Classifier Thresholds")]
        public double AdaptiveWallMultiplier { get; set; }

        [Range(10, 300)] [NinjaScriptProperty]
        [Display(Name = "4. Iceberg Min Executed Contracts", Order = 4, GroupName = "4. L2 Classifier Thresholds")]
        public int IcebergMinContracts { get; set; }

        [Range(1.5, 6.0)] [NinjaScriptProperty]
        [Display(Name = "5. Iceberg Executed/Displayed Ratio", Order = 5, GroupName = "4. L2 Classifier Thresholds")]
        public double IcebergRatio { get; set; }

        [Range(15, 500)] [NinjaScriptProperty]
        [Display(Name = "6. Stop Run Min Volume (Contracts)", Description = "250ms cascade volume threshold (NQ default: 45)", Order = 6, GroupName = "4. L2 Classifier Thresholds")]
        public int StopRunMinVolume { get; set; }

        [Range(2, 16)] [NinjaScriptProperty]
        [Display(Name = "7. Stop Run Min Ticks Cleared", Order = 7, GroupName = "4. L2 Classifier Thresholds")]
        public int StopRunMinTicks { get; set; }

        [Range(6.0, 40.0)] [NinjaScriptProperty]
        [Display(Name = "8. Min Scalp Target Magnet (Pts)", Order = 8, GroupName = "4. L2 Classifier Thresholds")]
        public double MinScalpTargetPts { get; set; }

        [Range(15.0, 60.0)] [NinjaScriptProperty]
        [Display(Name = "9. Max Scalp Target Magnet (Pts)", Order = 9, GroupName = "4. L2 Classifier Thresholds")]
        public double MaxScalpTargetPts { get; set; }
        #endregion

        protected override void OnStateChange()
        {
            if (State == State.SetDefaults)
            {
                ShowAgreementSignal = true;
                ShowAgreementBracket = true;
                AgreementUseMatchedBracket = true;
                AgreementMinimumVotes = 5;
                AgreementFixedStopPoints = 12;
                AgreementFixedTargetPoints = 22;
                AgreementBracketBars = 8;
                Description = "Order flow context, live market depth, session profiles, zones and analytical HUD.";
                Name                     = "OrderFlowContextBrain";
                Calculate                = Calculate.OnBarClose;
                IsOverlay                = true;
                DisplayInDataBox         = false;
                DrawOnPricePanel         = true;
                PaintPriceMarkers        = false;
                ScaleJustification       = NinjaTrader.Gui.Chart.ScaleJustification.Right;
                IsSuspendedWhileInactive = false;
                MaximumBarsLookBack      = MaximumBarsLookBack.Infinite;

                // 1. Master Feature Toggles
                DisplayMode              = ContextBrainDisplayMode.Execution;
                ShowStackedImbalance      = true;
                StackedImbalanceRatio      = 3.0;
                StackedImbalanceMinLevels  = 3;
                StackedImbalanceMinVolume  = 20;
                StackedImbalanceMinDifference = 15;
                StackedImbalanceIgnoreZero = true;
                StackedImbalanceStyle     = ContextBrainImbalanceStyle.CenterLine;
                StackedImbalanceActiveLimit = 3;
                StackedImbalanceCompletedLimit = 2;
                StackedImbalanceLookbackBars = 80;
                StackedImbalanceOpacity   = 60;
                ShowStackedImbalanceMilestones = false;
                ShowSessionContext       = true;
                ShowSessionPhaseMarkers  = true;
                EnableTapeSpeed          = true;
                ShowTapeSpeedMarkers     = true;
                TapeRateMetric           = ContextBrainTapeMetric.Trades;
                TapeBaselineBars         = 30;
                TapeFastMultiplier       = 1.8;
                TapeMinDeltaPct           = 15;
                UseEffortTapeSpeed        = false;
                ShowSessionVolumeProfiles = true;
                ShowSessionDeltaProfile  = true;
                UseEffortDeltaProfile    = true;
                ShowDevelopingPoc         = true;
                EnableMultiTfProfiles     = true;
                ShowMultiTfProfiles       = true;
                MultiTfTimeframes         = "15m,30m,1h,4h,ETH,RTH,SESSION";
                SessionProfileSplitMode   = "ETH_RTH";
                UseMultiTfProfileScoring  = true;
                MultiTfProximityTicks     = 8;
                MultiTfScoringTimeframes  = "30m,1h,4h,ETH,RTH";
                MultiTfVoteWeight         = 1;
                VwapAnchor               = ContextBrainVwapAnchor.Off;
                ShowDomChanges           = true;
                DeepEffortSignalProfile = SniperSignalProfile.Balanced;
                DeepEffortEngineMode = SniperExecutionMode.SniperAtZone;
                DeepEffortRequireEffortZone = true;
                DeepEffortRequireCvdDivergence = true;
                DeepEffortEnableZoneOriginCvdDiv = true;
                DeepEffortZoneOriginMinCvdSpread = 100;
                DeepEffortAllowAPlusExtremeOverride = false;
                DeepEffortExtremeVwapStdDev = 1.5;
                DeepEffortMinFadeBarSeconds = 3;
                DeepEffortSameDirCooldownBars = 4;
                DeepEffortDirectTouchToleranceTicks = 4;
                DeepEffortFrontRunProximityTicks = 16;
                DeepEffortMinAgeForFrontRunBars = 6;
                DeepEffortSweepGraceBars = 3;
                DeepEffortMaxSweepOvershootTicks = 48;
                DeepEffortExtendZonesInfinitely = true;
                DeepEffortShowEma20 = false;
                DeepEffortMinDeltaThreshold = 90;
                DeepEffortImbalanceRatio = 3.0;
                DeepEffortExhaustionPrintMax = 5;
                DeepEffortEnableTrap = true;
                DeepEffortEnableExhaustion = true;
                DeepEffortEnableBrickWall = true;
                DeepEffortEnableStacked = true;
                DeepEffortEnableInternalCvd = true;
                DeepEffortCvdMinSpread = 35;
                DeepEffortCvdStrongSpread = 140;
                DeepEffortCvdMacroLookback = 95;
                DeepEffortShowCvdDots = false;
                DeepEffortAskColor = Brushes.MediumAquamarine;
                DeepEffortBidColor = Brushes.MediumPurple;
                DeepEffortZoneOpacity = 13;
                DeepEffortZoneLineWidth = 1;
                DeepEffortAskBorderColor = Brushes.MediumAquamarine;
                DeepEffortBidBorderColor = Brushes.MediumPurple;
                DeepEffortShowScoreLabel = true;
                DeepEffortEnableAlerts = false;
                DeepEffortCustomMinCvdTier = 2;
                DeepEffortCustomAbsorptionMinCvd = 140;
                DeepEffortCustomMaxZoneTouches = 2;
                DeepEffortCustomUseEmaBias = true;
                DeepEffortCustomStrictExtremeCooldown = true;
                DeepEffortCustomCvdSyncBars = 2;
                DeepEffortUseBrainStackDetection = true;
                UseDeepEfforts           = true;
                DeepEffortsMinScore      = 6;
                ShowDeepEffortZones      = true;
                DeepEffortZoneLimit      = 0;
                ShowDeepEffortZoneBorders = true;
                UseEffortRetest50        = true;
                UseEffortVwap            = true;
                UseEffortProfile         = true;
                ShowDeepEffortSignals    = true;
                UseAtasHvn               = true;
                AtasHvnMinutes           = 30;
                UseAtasHeavyAbsorption   = true;
                AtasAbsorptionLookback   = 100;
                AtasAbsorptionDeviations = 2.0;
                ShowAtasHvnBands         = true;
                ShowAtasHvnHistograms    = true;
                ShowAtasAbsorptionBubbles = true;
                ShowHud                  = true;
                ShowHistoricalHeatmap    = false;
                ShowLiveDepthShading     = true;
                ShowAtasFullDom          = true;
                ShowLiquidityMarkers     = true;
                ShowPersistentZones      = true;
                EnableZoneReactions      = true;
                EnableAuto50Retest       = true;
                Enable50RetestOnBos      = true;
                ShowStopRuns             = true;
                ShowStopProfile          = true;
                ShowIcebergs             = true;
                ShowHeatmapEvents        = true;
                ShowHistoricalLevels     = true;
                ShowChochBosPills        = true;
                ShowSweepIcons           = true;
                ShowAggSweepChevrons     = false;

                // 2. Heatmap & DOM Style (Restful Video-Style Defaults)
                HeatmapStyle             = HeatmapVisualStyle.Monochrome;
                RenderBehindCandles      = true;
                AutoPercentileCutoff     = true;
                LowerCutoffPercentile    = 80.0;
                UpperCutoffPercentile    = 95.0;
                EnableGaussianSmoothing  = true;
                HeatmapOpacityPct        = 62;
                HeatmapRangeTicks        = 220;
                AtasDomMaxWidthPx        = 100;
                MaxLiquidityMarkers      = 3;
                HudCorner                = ContextBrainHudCorner.BottomLeft;
                PerformanceMode          = false;
                EnableHeatmapDiskCache   = false;

                // 3. Regime & Order Flow
                NyOpenTimeHHmmss         = 163000;
                ValueAreaPercent         = 70.0;
                MicroBalanceLookback     = 10;
                MicroBalanceMaxPts       = 42.0;
                MinChochImpulsePts       = 14.0;
                AbsorptionVolMultiplier  = 1.25;
                AbsorptionClusterPct     = 30.0;
                AbsorptionCvdLookback    = 5;
                SwingStrength            = 3;
                MinBosDelta              = 85;
                CvdFreightTrainSurge     = 450;

                // 4. L2 Classifier Thresholds (NQ)
                MaxL2ScanTicks           = 1000;
                AdaptiveWallFloor        = 10;
                AdaptiveWallMultiplier   = 2.4;
                IcebergMinContracts      = 25;
                IcebergRatio             = 2.2;
                StopRunMinVolume         = 45;
                StopRunMinTicks          = 3;
                MinScalpTargetPts        = 12.0;
                MaxScalpTargetPts        = 45.0;
            }
            else if (State == State.DataLoaded)
            {
                if (UseDeepEfforts)
                {
                    _deepEfforts = OrderFlowSniperEngine(
                        DeepEffortSignalProfile, DeepEffortEngineMode, DeepEffortRequireEffortZone,
                        DeepEffortRequireCvdDivergence, DeepEffortEnableZoneOriginCvdDiv, DeepEffortZoneOriginMinCvdSpread,
                        DeepEffortAllowAPlusExtremeOverride, DeepEffortExtremeVwapStdDev, DeepEffortsMinScore,
                        DeepEffortMinFadeBarSeconds, DeepEffortSameDirCooldownBars, DeepEffortDirectTouchToleranceTicks,
                        DeepEffortFrontRunProximityTicks, DeepEffortMinAgeForFrontRunBars, DeepEffortSweepGraceBars,
                        DeepEffortMaxSweepOvershootTicks, DeepEffortExtendZonesInfinitely, ShowDeepEffortZones,
                        false, DeepEffortMinDeltaThreshold, DeepEffortImbalanceRatio,
                        DeepEffortExhaustionPrintMax, DeepEffortEnableTrap, DeepEffortEnableExhaustion,
                        DeepEffortEnableBrickWall, DeepEffortEnableStacked, DeepEffortEnableInternalCvd,
                        DeepEffortCvdMinSpread, DeepEffortCvdStrongSpread, DeepEffortCvdMacroLookback,
                        false, DeepEffortAskColor, DeepEffortBidColor,
                        DeepEffortZoneOpacity, ShowDeepEffortZoneBorders, DeepEffortZoneLineWidth,
                        DeepEffortAskBorderColor, DeepEffortBidBorderColor, DeepEffortShowScoreLabel,
                        false, DeepEffortCustomMinCvdTier, DeepEffortCustomAbsorptionMinCvd,
                        DeepEffortCustomMaxZoneTouches, DeepEffortCustomUseEmaBias, DeepEffortCustomStrictExtremeCooldown,
                        DeepEffortCustomCvdSyncBars);
                    _deepEfforts.HostedByContextBrain = true;
                    _deepEfforts.CollectCandidateAudit = SaveReviewJournal || ShowExperimentalBboReversal || ShowAgreementSignal;
                }
                if (UseAtasHvn) _atasHvnStudy = new AtasHvnStudy(AtasHvnMinutes, 70, 80, 5, 3, 0, 5, 2500, 0);
                if (UseAtasHeavyAbsorption)
                    _atasAbsorptionStudy = new AtasHeavyAbsorptionStudy(AtasAbsorptionLookback, AtasAbsorptionDeviations, AtasAbsorptionMinimum, true);
                _newYorkZone = TimeZoneInfo.FindSystemTimeZoneById("Eastern Standard Time");
                _cairoZone = TimeZoneInfo.FindSystemTimeZoneById("Egypt Standard Time");
                _londonZone = TimeZoneInfo.FindSystemTimeZoneById("GMT Standard Time");
                _tokyoZone = TimeZoneInfo.FindSystemTimeZoneById("Tokyo Standard Time");
                if (RenderBehindCandles) SetZOrder(-1);

                _cvdClose             = new Series<double>(this, MaximumBarsLookBack.Infinite);
                _regimeSeries         = new Series<double>(this, MaximumBarsLookBack.Infinite);
                _allowedDirSeries     = new Series<double>(this, MaximumBarsLookBack.Infinite);
                _structureSeries      = new Series<double>(this, MaximumBarsLookBack.Infinite);
                _earlyAbsSeries       = new Series<double>(this, MaximumBarsLookBack.Infinite);
                _retest50SignalSeries = new Series<double>(this, MaximumBarsLookBack.Infinite);
                _zoneReactionSeries   = new Series<double>(this, MaximumBarsLookBack.Infinite);
                _stopRunSeries        = new Series<double>(this, MaximumBarsLookBack.Infinite);
                _analyticalSignal      = new Series<double>(this, MaximumBarsLookBack.Infinite);
                _stopRunSessionIterator = new SessionIterator(Bars);

                _titleFont = new NinjaTrader.Gui.Tools.SimpleFont("Segoe UI", 11.5) { Bold = true };
                _valFont   = new NinjaTrader.Gui.Tools.SimpleFont("Segoe UI", 9.8)  { Bold = true };
                _monoFont  = new NinjaTrader.Gui.Tools.SimpleFont("Consolas", 10.0) { Bold = true };
                _microFont = new NinjaTrader.Gui.Tools.SimpleFont("Segoe UI", 7.8)  { Bold = true };
                _badgeFont = new NinjaTrader.Gui.Tools.SimpleFont("Segoe UI", 8.5)  { Bold = true };

            }
            else if (State == State.Historical)
            {
                if (RenderBehindCandles) SetZOrder(-1);
                ResetSessionStateOnly();
                if (UseDatabentoReplay) OpenDatabentoReplay();
            }
            else if (State == State.Realtime && SaveReviewJournal)
            {
                _compactPlaybackReport = CompactPlaybackReportOnly && Connection.PlaybackConnection != null;
                StartWireAudit();
            }
            else if (State == State.Terminated)
            {
                if (SaveReviewJournal)
                {
                    try { StopWireAudit(); }
                    catch (Exception ex) { Print("ContextBrain raw journal close: " + ex.Message); }
                    try { _compactResearchWriter?.Dispose(); }
                    catch (IOException ex) { Print("ContextBrain compact journal close: " + ex.Message); }
                    if (_compactPlaybackReport)
                    {
                        if (_auditStem != null)
                        {
                            try { SaveCandidateJournal(_auditStem); }
                            catch (Exception ex) { Print("ContextBrain compact candidate journal: " + ex.Message); }
                        }
                    }
                    else SaveAnalyticalJournal();
                }
                CloseDatabentoReplay();
                RemoveHudOverlay();
                DetachDirectionStripHover();
                if (Instrument != null) OrderFlowContextBus.Clear(Instrument.FullName);
                ResetSessionStateOnly();
            }
        }

        protected override void OnConnectionStatusUpdate(ConnectionStatusEventArgs update)
        {
            if (_wireAuditQueue == null) return;
            QueueWire(new WireAuditRow
            {
                Kind = "Connection", Bar = _currentBarIdx,
                Operation = update.Status.ToString(), Detail = update.PriceStatus.ToString()
            });
        }

        private void ResetSessionStateOnly()
        {
            _volProfile.Clear(); _deltaProfile.Clear(); _tpoProfile.Clear();
            _recentSessionRanges.Clear(); _recentBarSecs.Clear(); _recentBarVols.Clear();
            _swingHighs.Clear(); _swingLows.Clear();

            lock (_visualLock)
            {
                _chartMarkers.Clear(); _saturationZones.Clear(); _retest50Zones.Clear();
                _agreementMarks.Clear();
                _closedSaturationZones.Clear(); _activeImbalanceZones.Clear(); _closedImbalanceZones.Clear();
                _closedVolumeProfiles.Clear();
                _currentVolumeProfile = null;
                _mtfClosedProfiles.Clear();
                _mtfActiveBuckets.Clear();
                _mtfVirginPocs.Clear();
                _reviews.Clear();
                _latestReview = null;
                _lastEffortSignal = null;
                _candidateJournal.Clear();
                _contextJournal.Clear();
                _markerJournal.Clear();
                _fullBarJournal.Clear();
                _zoneJournal.Clear();
                while (_snapshotJournal.TryDequeue(out _)) { }
                _cvdJournal.Clear();
                _tapeJournal.Clear();
                _tapeRates.Clear();
                _tapePulseBar = -1;
                _effortZones = Array.Empty<OrderFlowSniperEngine.EffortZoneItem>();
                _pocHistory.Clear();
                _stopProfileBuy.Clear(); _stopProfileSell.Clear();
            }

            _currentBarIdx = 0; _sessionStartBarIdx = 0;
            _sessionOpen = 0; _sessionHigh = double.MinValue; _sessionLow = double.MaxValue;
            _sessionPoc = 0; _sessionVah = 0; _sessionVal = 0;
            _priorPoc = 0; _priorVah = 0; _priorVal = 0; _priorClose = 0;
            _ibActive = false; _ibCompleted = false; _ibHigh = 0; _ibLow = 0; _poorHigh = 0; _poorLow = 0;
            _vwapSumPV = 0; _vwapSumV = 0; _vwapSumP2V = 0; _vwapVal = 0; _vwapStd1 = 0; _sessionSecSum = 0; _sessionBarCount = 0;
            _barsAcceptedAboveVah = 0; _barsAcceptedBelowVal = 0; _barsWasAboveVah = 0; _barsWasBelowVal = 0;
            _barsSinceSessionHigh = 0; _barsSinceSessionLow = 0; _isMicroBalance = false;
            _structureTrend = 0; _consecBosCount = 0; _lastStructureEvent = 0; _lastStructureTag = "NEUTRAL";
            _cvdFreightTrainState = 0;
            _earlyAbsDir = 0; _earlyAbsPrice = 0; _earlyAbsDecayBars = 0; _earlyAbsText = string.Empty;
            _lastZoneRxnDir = 0; _lastZoneRxnPx = 0; _lastZoneRxnStar = false; _zoneRxnDecayBars = 0;
            _activeSetupBanner = string.Empty; _setupBannerDecayBars = 0;

            _atasDomLadder    = new List<DomLadderVisual>();

            lock (_bookLock)
            {
                _liveBids.Clear(); _liveAsks.Clear(); _wallMemory.Clear();
                _reversalQuotes.Clear();
                _recentTradedByTick.Clear(); _tapeBurstWindow.Clear(); _algoWaves.Clear();
                _recentTicks8s.Clear(); _stopBurst.Reset();
                _pendingStopRuns.Clear();
                _stopRunSessionBegin = DateTime.MinValue;
                _bestBidPrice = 0; _bestAskPrice = 0; _depthEventCount = 0; _lastPrice = 0;
                _lastBidDepthTime = _lastAskDepthTime = DateTime.MinValue;
                _reviewDepthEvents.Clear();
                _reviewDepthOverflow = DateTime.MinValue;
                _prevNearBidVol = 0; _prevNearAskVol = 0; _nearBidFlowDelta = 0; _nearAskFlowDelta = 0;
                _activeL2EventType = L2OrderFlowEventType.None; _activeL2EventPrice = 0; _activeL2EventText = string.Empty;
                _algoPressureDir = 0; _algoWaveCount = 0; _algoRadarText = "ALGOS: NEUTRAL"; _bookDirty = false;
            }
        }

        [Display(Name = "Use Databento Replay", GroupName = "Databento Replay", Order = 0)]
        public bool UseDatabentoReplay { get; set; }

        [Display(Name = "Prepared replay file (.ofdepth)", GroupName = "Databento Replay", Order = 1)]
        public string DatabentoReplayFile { get; set; }

        private const string DatabentoReplayFormat = "OFD1";
        private static readonly DateTime ReplayEpoch = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc);
        private BinaryReader _replayReader, _replayBboReader;
        private int _replayBboResolution;
        private readonly List<double> _replaySeconds = new List<double>();
        private readonly List<long> _replayOffsets = new List<long>();
        private int _replayFrame = -1;
        private double _replayLastSecond = double.NaN;
        private volatile string _replayStatus = "REPLAY N/A";

        private void OpenDatabentoReplay()
        {
            try
            {
                if (string.IsNullOrWhiteSpace(DatabentoReplayFile))
                    throw new InvalidDataException("Enter the prepared .ofdepth file path.");
                _replayReader = new BinaryReader(File.OpenRead(DatabentoReplayFile));
                var stream = _replayReader.BaseStream;
                string format = System.Text.Encoding.ASCII.GetString(_replayReader.ReadBytes(4));
                string contract = System.Text.Encoding.ASCII.GetString(_replayReader.ReadBytes(8)).TrimEnd('\0');
                int range = _replayReader.ReadInt32();
                if (format != DatabentoReplayFormat || range != 1000 || TickSize != 0.25)
                    throw new InvalidDataException("Unsupported replay file or tick size.");

                const string months = "FGHJKMNQUVXZ";
                int month = contract.Length >= 4 ? months.IndexOf(contract[2]) + 1 : 0;
                int year;
                DateTime expiry;
                if (month < 1 || !contract.StartsWith("NQ", StringComparison.Ordinal)
                    || !int.TryParse(contract.Substring(3), out year)
                    || !DateTime.TryParseExact(Instrument.FullName, "'NQ 'MM-yy",
                        System.Globalization.CultureInfo.InvariantCulture,
                        System.Globalization.DateTimeStyles.None, out expiry)
                    || expiry.Month != month || expiry.Year % (contract.Length == 4 ? 10 : 100) != year)
                    throw new InvalidDataException("Replay contract " + contract + " does not match " + Instrument.FullName + ".");

                while (stream.Position < stream.Length)
                {
                    long offset = stream.Position;
                    double second = _replayReader.ReadDouble();
                    _replayReader.ReadInt32(); // Last recorded trade price in ticks.
                    int bids = _replayReader.ReadInt32(), asks = _replayReader.ReadInt32();
                    long bytes = 8L * (bids + (long)asks);
                    if (double.IsNaN(second) || second < 0 || second > 253402300799d
                        || (_replaySeconds.Count > 0 && second <= _replaySeconds[_replaySeconds.Count - 1])
                        || bids < 1 || bids > range + 1 || asks < 1 || asks > range + 1
                        || bytes > stream.Length - stream.Position)
                        throw new InvalidDataException("Invalid replay depth frame.");
                    _replaySeconds.Add(second);
                    _replayOffsets.Add(offset);
                    stream.Position += bytes;
                }

                if (_replaySeconds.Count == 0) throw new InvalidDataException("The replay file is empty.");
                OpenReplayBbo(contract);
                _replayStatus = "REPLAY READY";
                Print("Context Brain: opened " + _replaySeconds.Count + " Databento depth frames for " + contract + ".");
            }
            catch (Exception ex) when (ex is IOException || ex is InvalidDataException || ex is ArgumentException || ex is UnauthorizedAccessException)
            {
                CloseDatabentoReplay();
                _replayStatus = "REPLAY FILE ERR";
                Print("Context Brain Databento Replay: " + ex.Message);
            }
        }

        private void OpenReplayBbo(string contract)
        {
            string path = Path.ChangeExtension(DatabentoReplayFile, ".ofbbo");
            if (!ShowExperimentalBboReversal || !File.Exists(path)) return;
            try
            {
                _replayBboReader = new BinaryReader(File.OpenRead(path));
                var stream = _replayBboReader.BaseStream;
                string format = System.Text.Encoding.ASCII.GetString(_replayBboReader.ReadBytes(4));
                string fileContract = System.Text.Encoding.ASCII.GetString(_replayBboReader.ReadBytes(8)).TrimEnd('\0');
                int resolution = _replayBboReader.ReadInt32();
                if (format != "OFB1" || fileContract != contract || (resolution != 10 && resolution != 100)
                    || stream.Length <= 16 || (stream.Length - 16) % 24 != 0)
                    throw new InvalidDataException("Invalid BBO header, contract or record size.");
                _replayBboResolution = resolution;
                Print("Context Brain: using " + resolution + " ms Databento BBO samples.");
            }
            catch (Exception ex) when (ex is IOException || ex is InvalidDataException || ex is UnauthorizedAccessException)
            {
                _replayBboReader?.Dispose();
                _replayBboReader = null;
                Print("Context Brain BBO: " + ex.Message);
            }
        }

        // Call under _bookLock. The sidecar contains fixed records ordered by publication time.
        private ReversalQuote ReadReplayBbo(DateTime cutoff)
        {
            var zone = NinjaTrader.Core.Globals.GeneralOptions.TimeZoneInfo;
            var local = DateTime.SpecifyKind(cutoff, DateTimeKind.Unspecified);
            if (zone.IsInvalidTime(local) || zone.IsAmbiguousTime(local)) return default(ReversalQuote);
            double limit = (TimeZoneInfo.ConvertTimeToUtc(local, zone) - ReplayEpoch).TotalMilliseconds;
            var stream = _replayBboReader.BaseStream;
            long lo = 0, hi = (stream.Length - 16) / 24;
            while (lo < hi)
            {
                long middle = lo + (hi - lo) / 2;
                stream.Position = 16 + middle * 24;
                if (_replayBboReader.ReadDouble() < limit) lo = middle + 1;
                else hi = middle;
            }
            if (lo == 0) return default(ReversalQuote);
            stream.Position = 16 + (lo - 1) * 24;
            double age = limit - _replayBboReader.ReadDouble();
            if (age <= 0 || age > 1000) return default(ReversalQuote);
            double bid = _replayBboReader.ReadInt32() * TickSize, ask = _replayBboReader.ReadInt32() * TickSize;
            int bidSize = _replayBboReader.ReadInt32(), askSize = _replayBboReader.ReadInt32();
            if (bid <= 0 || ask <= bid || bidSize <= 0 || askSize <= 0) return default(ReversalQuote);
            return new ReversalQuote {Time = cutoff.AddMilliseconds(-age), Bid = bid, Ask = ask, BidSize = bidSize, AskSize = askSize};
        }


        private void CloseDatabentoReplay()
        {
            lock (_depthAnalysisLock)
            {
                _replayReader?.Dispose();
                _replayReader = null;
                lock (_bookLock)
                {
                    _replayBboReader?.Dispose();
                    _replayBboReader = null;
                }
                _replaySeconds.Clear();
                _replayOffsets.Clear();
            }
        }

        private void UpdateDatabentoReplay(DateTime marketTime, double price)
        {
            if (marketTime == DateTime.MinValue) return;
            var chartZone = NinjaTrader.Core.Globals.GeneralOptions.TimeZoneInfo;
            var chartTime = DateTime.SpecifyKind(marketTime, DateTimeKind.Unspecified);
            if (chartZone.IsInvalidTime(chartTime) || chartZone.IsAmbiguousTime(chartTime)) return;
            double second = (TimeZoneInfo.ConvertTimeToUtc(chartTime, chartZone) - ReplayEpoch).TotalSeconds;
            lock (_depthAnalysisLock)
            {
                if (_replayReader == null) return;
                int index = _replaySeconds.BinarySearch(second);
                if (index < 0) index = ~index - 1;
                if (index >= 0 && second - _replaySeconds[index] > 2) index = -1;
                bool rewind = second < _replayLastSecond;
                _replayLastSecond = second;
                if (index == _replayFrame && !rewind) return;

                lock (_bookLock)
                {
                    if (rewind || index < 0)
                    {
                        _wallMemory.Clear();
                        _recentTradedByTick.Clear();
                        _reviewDepthEvents.Clear();
                        _prevNearBidVol = _prevNearAskVol = _nearBidFlowDelta = _nearAskFlowDelta = 0;
                        _activeL2EventType = L2OrderFlowEventType.None;
                        _activeL2EventPrice = 0;
                        _activeL2EventText = string.Empty;
                        _l2EventExpiry = DateTime.MinValue;
                        _lastDeltaWindowTime = DateTime.MinValue;
                    }
                    _liveBids.Clear();
                    _liveAsks.Clear();
                    _lastMarketTime = marketTime;
                    _lastPrice = price;
                    _replayFrame = index;
                    _lastBidDepthTime = _lastAskDepthTime = DateTime.MinValue;
                    _bestBidPrice = _bestAskPrice = 0;
                    if (index >= 0)
                    {
                        _replayReader.BaseStream.Position = _replayOffsets[index] + 12;
                        int bids = _replayReader.ReadInt32(), asks = _replayReader.ReadInt32();
                        for (int i = 0; i < bids; i++)
                            _liveBids.Add(new DomRow { Price = _replayReader.ReadInt32() * TickSize, Volume = _replayReader.ReadInt32() });
                        for (int i = 0; i < asks; i++)
                            _liveAsks.Add(new DomRow { Price = _replayReader.ReadInt32() * TickSize, Volume = _replayReader.ReadInt32() });
                        _bestBidPrice = _liveBids[0].Price;
                        _bestAskPrice = _liveAsks[0].Price;
                        _lastBidDepthTime = _lastAskDepthTime = marketTime.AddSeconds(_replaySeconds[index] - second);
                        _depthEventCount++;
                    }
                    if (rewind || index < 0) _reversalQuotes.Clear();
                    if (index >= 0 && _replayBboReader == null) RecordReversalQuote(_lastBidDepthTime);
                    _replayStatus = index >= 0 ? "DB REPLAY" : "REPLAY N/A";
                }
                AnalyzeDepthBook();
            }
        }


        [Display(Name = "Show Experimental BBO Reversal", GroupName = "0. Chart Display", Order = 8)]
        public bool ShowExperimentalBboReversal { get; set; }

        [Display(Name = "Show Agreement Signal", GroupName = "Agreement Signal", Order = 0)]
        public bool ShowAgreementSignal { get; set; }

        [Range(1, 114)]
        [Display(Name = "Minimum Agreements", GroupName = "Agreement Signal", Order = 1)]
        public int AgreementMinimumVotes { get; set; }

        [Display(Name = "Draw Profit and Risk Zones", GroupName = "Agreement Signal", Order = 2)]
        public bool ShowAgreementBracket { get; set; }

        [Display(Name = "Use Highest Ranked Match for SL and TP", GroupName = "Agreement Signal", Order = 3)]
        public bool AgreementUseMatchedBracket { get; set; }

        [Range(0.25, 500)]
        [Display(Name = "Fixed Stop (Points)", GroupName = "Agreement Signal", Order = 4)]
        public double AgreementFixedStopPoints { get; set; }

        [Range(0.25, 500)]
        [Display(Name = "Fixed Target (Points)", GroupName = "Agreement Signal", Order = 5)]
        public double AgreementFixedTargetPoints { get; set; }

        [Range(1, 100)]
        [Display(Name = "Risk and Profit Zone Width (Bars)", GroupName = "Agreement Signal", Order = 6)]
        public int AgreementBracketBars { get; set; }

        private sealed class AgreementRule
        {
            public readonly ulong Mask;
            public readonly double Stop, Target;
            public readonly string Name;

            public AgreementRule(ulong mask, double stop, double target, string name)
            {
                Mask = mask;
                Stop = stop;
                Target = target;
                Name = name;
            }
        }

        // Frozen representative per group, in rank order from the Nov 10 agreement export.
        // Historical aliases do not add votes or change the representative's live predicate.
        private static readonly AgreementRule[] AgreementRules =
        {
            new AgreementRule(0x200003UL, 8, 22, "EXHAUST + Opposing delta + Zone ProfileVal"),
            new AgreementRule(0x800021UL, 10, 26, "EXHAUST + Fast + acceleration 1.5x + Zone EFF None"),
            new AgreementRule(0x20000aUL, 8, 15, "Known L2 target + Opposing delta + Zone ProfileVal"),
            new AgreementRule(0x15UL, 40, 50, "Agreeing delta + EXHAUST + Fast tape"),
            new AgreementRule(0x820008UL, 10, 15, "FailedAuctionDown + Known L2 target + Zone EFF None"),
            new AgreementRule(0x812UL, 10, 30, "Fast tape + Opposing delta + Score 8+"),
            new AgreementRule(0x201002UL, 8, 15, "CVD points 3+ + Opposing delta + Zone ProfileVal"),
            new AgreementRule(0x80011UL, 10, 22, "EXHAUST + Fast tape + TrendDown"),
            new AgreementRule(0x101020UL, 10, 50, "CVD points 3+ + Fast + acceleration 1.5x + RangeRotation"),
            new AgreementRule(0x842UL, 10, 30, "Opposing delta + Phase pace 1.8+ + Score 8+"),
            new AgreementRule(0x45UL, 40, 50, "Agreeing delta + EXHAUST + Phase pace 1.8+"),
            new AgreementRule(0x2100004UL, 22, 40, "Agreeing delta + RangeRotation + Zone Imbalance"),
            new AgreementRule(0x2100001UL, 22, 40, "EXHAUST + RangeRotation + Zone Imbalance"),
            new AgreementRule(0x210002UL, 8, 15, "Heavy absorption same bar + Opposing delta + Zone ProfileVal"),
            new AgreementRule(0x48002UL, 14, 26, "FailedAuctionUp + Lightning agrees + Opposing delta"),
            new AgreementRule(0x2001800UL, 30, 50, "CVD points 3+ + Score 8+ + Zone Imbalance"),
            new AgreementRule(0x2001004UL, 40, 50, "Agreeing delta + CVD points 3+ + Zone Imbalance"),
            new AgreementRule(0x1010008UL, 4, 8, "Heavy absorption same bar + Known L2 target + Zone EFF Imbalance"),
            new AgreementRule(0x4000010UL, 12, 45, "Fast tape + Zone Absorption"),
            new AgreementRule(0x2408UL, 30, 45, "Brain aligned + Known L2 target + Tape low progress"),
            new AgreementRule(0x4000aUL, 35, 26, "FailedAuctionUp + Known L2 target + Opposing delta"),
            new AgreementRule(0x40002UL, 35, 26, "FailedAuctionUp + Opposing delta"),
            new AgreementRule(0x50002UL, 26, 26, "FailedAuctionUp + Heavy absorption same bar + Opposing delta"),
            new AgreementRule(0x104UL, 40, 50, "Agreeing delta + Fast aligned progress"),
            new AgreementRule(0x108004UL, 40, 50, "Agreeing delta + Lightning agrees + RangeRotation"),
            new AgreementRule(0x1022UL, 10, 30, "CVD points 3+ + Fast + acceleration 1.5x + Opposing delta"),
            new AgreementRule(0x80018UL, 19, 30, "Fast tape + Known L2 target + TrendDown"),
            new AgreementRule(0x80050UL, 19, 30, "Fast tape + Phase pace 1.8+ + TrendDown"),
            new AgreementRule(0x40003UL, 35, 26, "EXHAUST + FailedAuctionUp + Opposing delta"),
            new AgreementRule(0x2100008UL, 22, 30, "Known L2 target + RangeRotation + Zone Imbalance"),
            new AgreementRule(0x50008UL, 35, 26, "FailedAuctionUp + Heavy absorption same bar + Known L2 target"),
            new AgreementRule(0x100030UL, 10, 50, "Fast + acceleration 1.5x + Fast tape + RangeRotation"),
            new AgreementRule(0x1001008UL, 19, 50, "CVD points 3+ + Known L2 target + Zone EFF Imbalance"),
            new AgreementRule(0x8001008UL, 22, 22, "CVD points 3+ + Known L2 target + Zone Hvn"),
            new AgreementRule(0x144UL, 40, 50, "Agreeing delta + Fast aligned progress + Phase pace 1.8+"),
            new AgreementRule(0x1001001UL, 40, 50, "CVD points 3+ + EXHAUST + Zone EFF Imbalance"),
            new AgreementRule(0x210008UL, 10, 10, "Heavy absorption same bar + Known L2 target + Zone ProfileVal"),
            new AgreementRule(0x405UL, 6, 6, "Agreeing delta + EXHAUST + Tape low progress"),
            new AgreementRule(0x801010UL, 10, 30, "CVD points 3+ + Fast tape + Zone EFF None"),
            new AgreementRule(0x822UL, 10, 30, "Fast + acceleration 1.5x + Opposing delta + Score 8+"),
            new AgreementRule(0x10810UL, 10, 30, "Fast tape + Heavy absorption same bar + Score 8+"),
            new AgreementRule(0x210001UL, 8, 10, "EXHAUST + Heavy absorption same bar + Zone ProfileVal"),
            new AgreementRule(0x105UL, 40, 35, "Agreeing delta + EXHAUST + Fast aligned progress"),
            new AgreementRule(0x100014UL, 40, 35, "Agreeing delta + Fast tape + RangeRotation"),
            new AgreementRule(0x10001002UL, 30, 30, "CVD points 3+ + Opposing delta + Zone VwapBand"),
            new AgreementRule(0x80a000UL, 4, 45, "Brain aligned + Lightning agrees + Zone EFF None"),
            new AgreementRule(0x4802UL, 30, 30, "Brain opposite + Opposing delta + Score 8+"),
            new AgreementRule(0x81UL, 30, 30, "EXHAUST + Fast streak 2+"),
            new AgreementRule(0x14UL, 40, 50, "Agreeing delta + Fast tape"),
            new AgreementRule(0x108010UL, 40, 45, "Fast tape + Lightning agrees + RangeRotation"),
            new AgreementRule(0x10000002UL, 40, 30, "Opposing delta + Zone VwapBand"),
            new AgreementRule(0x1060UL, 10, 50, "CVD points 3+ + Fast + acceleration 1.5x + Phase pace 1.8+"),
            new AgreementRule(0x8000008UL, 30, 22, "Known L2 target + Zone Hvn"),
            new AgreementRule(0x80003UL, 40, 22, "EXHAUST + Opposing delta + TrendDown"),
            new AgreementRule(0x80802UL, 4, 30, "Opposing delta + Score 8+ + TrendDown"),
            new AgreementRule(0x820001UL, 10, 15, "EXHAUST + FailedAuctionDown + Zone EFF None"),
            new AgreementRule(0x80UL, 40, 26, "Fast streak 2+"),
            new AgreementRule(0x2080UL, 10, 50, "Brain aligned + Fast streak 2+"),
            new AgreementRule(0x211000UL, 10, 10, "CVD points 3+ + Heavy absorption same bar + Zone ProfileVal"),
            new AgreementRule(0x1200UL, 8, 40, "CVD points 3+ + Fast directional stall"),
            new AgreementRule(0x100021UL, 10, 50, "EXHAUST + Fast + acceleration 1.5x + RangeRotation"),
            new AgreementRule(0x800012UL, 10, 26, "Fast tape + Opposing delta + Zone EFF None"),
            new AgreementRule(0x14001UL, 30, 19, "Brain opposite + EXHAUST + Heavy absorption same bar"),
            new AgreementRule(0x4010UL, 19, 22, "Brain opposite + Fast tape"),
            new AgreementRule(0x4003UL, 40, 19, "Brain opposite + EXHAUST + Opposing delta"),
            new AgreementRule(0x1104UL, 40, 35, "Agreeing delta + CVD points 3+ + Fast aligned progress"),
            new AgreementRule(0x10cUL, 40, 35, "Agreeing delta + Fast aligned progress + Known L2 target"),
            new AgreementRule(0x100044UL, 40, 35, "Agreeing delta + Phase pace 1.8+ + RangeRotation"),
            new AgreementRule(0x141UL, 40, 35, "EXHAUST + Fast aligned progress + Phase pace 1.8+"),
            new AgreementRule(0x10060UL, 10, 26, "Fast + acceleration 1.5x + Heavy absorption same bar + Phase pace 1.8+"),
            new AgreementRule(0x100802UL, 19, 4, "Opposing delta + RangeRotation + Score 8+"),
            new AgreementRule(0x2101000UL, 30, 26, "CVD points 3+ + RangeRotation + Zone Imbalance"),
            new AgreementRule(0x300001UL, 8, 15, "EXHAUST + RangeRotation + Zone ProfileVal"),
            new AgreementRule(0x10008008UL, 30, 30, "Known L2 target + Lightning agrees + Zone VwapBand"),
            new AgreementRule(0x400009UL, 40, 30, "EXHAUST + Known L2 target + Zone ProfilePoc"),
            new AgreementRule(0x8001001UL, 30, 30, "CVD points 3+ + EXHAUST + Zone Hvn"),
            new AgreementRule(0x1000808UL, 26, 22, "Known L2 target + Score 8+ + Zone EFF Imbalance"),
            new AgreementRule(0x100104UL, 12, 30, "Agreeing delta + Fast aligned progress + RangeRotation"),
            new AgreementRule(0x98UL, 40, 26, "Fast streak 2+ + Fast tape + Known L2 target"),
            new AgreementRule(0x800011UL, 10, 26, "EXHAUST + Fast tape + Zone EFF None"),
            new AgreementRule(0x3400UL, 12, 12, "Brain aligned + CVD points 3+ + Tape low progress"),
            new AgreementRule(0x209000UL, 12, 12, "CVD points 3+ + Lightning agrees + Zone ProfileVal"),
            new AgreementRule(0x32UL, 10, 26, "Fast + acceleration 1.5x + Fast tape + Opposing delta"),
            new AgreementRule(0x49000UL, 4, 45, "CVD points 3+ + FailedAuctionUp + Lightning agrees"),
            new AgreementRule(0x804004UL, 12, 8, "Agreeing delta + Brain opposite + Zone EFF None"),
            new AgreementRule(0x14002UL, 30, 19, "Brain opposite + Heavy absorption same bar + Opposing delta"),
            new AgreementRule(0x1cUL, 40, 50, "Agreeing delta + Fast tape + Known L2 target"),
            new AgreementRule(0x54UL, 40, 50, "Agreeing delta + Fast tape + Phase pace 1.8+"),
            new AgreementRule(0x1014UL, 40, 50, "Agreeing delta + CVD points 3+ + Fast tape"),
            new AgreementRule(0x2000005UL, 40, 50, "Agreeing delta + EXHAUST + Zone Imbalance"),
            new AgreementRule(0x10000003UL, 6, 22, "EXHAUST + Opposing delta + Zone VwapBand"),
            new AgreementRule(0x804000UL, 30, 10, "Brain opposite + Zone EFF None"),
            new AgreementRule(0x1020UL, 10, 50, "CVD points 3+ + Fast + acceleration 1.5x"),
            new AgreementRule(0x1000008UL, 40, 22, "Known L2 target + Zone EFF Imbalance"),
            new AgreementRule(0x4000400UL, 12, 50, "Tape low progress + Zone Absorption"),
            new AgreementRule(0x804800UL, 35, 19, "Brain opposite + Score 8+ + Zone EFF None"),
            new AgreementRule(0x4010002UL, 22, 12, "Heavy absorption same bar + Opposing delta + Zone Absorption"),
            new AgreementRule(0x100810UL, 12, 30, "Fast tape + RangeRotation + Score 8+"),
            new AgreementRule(0x81001UL, 35, 10, "CVD points 3+ + EXHAUST + TrendDown"),
            new AgreementRule(0x101002UL, 35, 4, "CVD points 3+ + Opposing delta + RangeRotation"),
            new AgreementRule(0x1108UL, 40, 35, "CVD points 3+ + Fast aligned progress + Known L2 target"),
            new AgreementRule(0x1140UL, 40, 35, "CVD points 3+ + Fast aligned progress + Phase pace 1.8+"),
            new AgreementRule(0x10001010UL, 40, 35, "CVD points 3+ + Fast tape + Zone VwapBand"),
            new AgreementRule(0x148UL, 40, 35, "Fast aligned progress + Known L2 target + Phase pace 1.8+"),
            new AgreementRule(0x48800UL, 8, 45, "FailedAuctionUp + Lightning agrees + Score 8+"),
            new AgreementRule(0x1000000aUL, 40, 30, "Known L2 target + Opposing delta + Zone VwapBand"),
            new AgreementRule(0x804008UL, 30, 10, "Brain opposite + Known L2 target + Zone EFF None"),
            new AgreementRule(0x400005UL, 40, 30, "Agreeing delta + EXHAUST + Zone ProfilePoc"),
            new AgreementRule(0x800aUL, 26, 4, "Known L2 target + Lightning agrees + Opposing delta"),
            new AgreementRule(0x2000804UL, 30, 26, "Agreeing delta + Score 8+ + Zone Imbalance"),
            new AgreementRule(0x301000UL, 8, 15, "CVD points 3+ + RangeRotation + Zone ProfileVal"),
            new AgreementRule(0x1080UL, 40, 26, "CVD points 3+ + Fast streak 2+"),
            new AgreementRule(0xd0UL, 40, 26, "Fast streak 2+ + Fast tape + Phase pace 1.8+"),
            new AgreementRule(0x4003000UL, 30, 26, "Brain aligned + CVD points 3+ + Zone Absorption"),
        };

        private readonly List<BarReview> _agreementMarks = new List<BarReview>();

        // Each group counts once per category, even if its rule uses multiple features in that category.
        private static readonly (string Name, ulong Mask)[] AgreementReasonMasks =
        {
            ("CVD", 0x1000UL), ("Bar delta", 0x6UL), ("Tape", 0x7F0UL),
            ("Absorption", 0x4010000UL), ("L2 target", 0x8UL), ("Lightning", 0x8000UL),
            ("Zone / profile", 0x1BE00000UL), ("Regime / bias", 0x1E6000UL),
            ("Exhaustion", 0x1UL), ("Score", 0x800UL)
        };

        private void EvaluateAgreementSignal(BarReview review, ContextBrainSnapshot snap)
        {
            if (!ShowAgreementSignal || review == null || snap == null || review.EffortScore == 0) return;
            int side = Math.Sign(review.EffortScore);
            var audit = side > 0 ? review.BullAudit : review.BearAudit;
            if (audit?.Decision != "Eligible") return;

            ulong features = ReadAgreementFeatures(review, snap, side, audit, out bool knownWall);
            review.AgreementKnownL2Wall = knownWall;

            var matched = new List<AgreementRule>();
            foreach (var rule in AgreementRules)
                if ((features & rule.Mask) == rule.Mask) matched.Add(rule);
            if (matched.Count == 0) return;

            string mtfAlignedHits = side > 0 ? review.MtfBullHits : review.MtfBearHits;
            int mtfBonus = (UseMultiTfProfileScoring && MultiTfVoteWeight > 0 && !string.IsNullOrEmpty(mtfAlignedHits))
                ? MultiTfVoteWeight
                : 0;
            int totalVotes = matched.Count + mtfBonus;

            var winner = matched[0];
            string reasonSummary = string.Join("  ·  ", AgreementReasonMasks
                .Select(reason => (reason.Name, Count: matched.Count(rule => (rule.Mask & reason.Mask) != 0)))
                .Where(reason => reason.Count > 0).OrderByDescending(reason => reason.Count)
                .Select(reason => reason.Name + " " + reason.Count + "/" + matched.Count));
            if (mtfBonus > 0)
                reasonSummary = string.IsNullOrEmpty(reasonSummary)
                    ? ("MTF Profile +" + mtfBonus + " (" + mtfAlignedHits + ")")
                    : (reasonSummary + "  ·  MTF +" + mtfBonus + " (" + mtfAlignedHits + ")");

            review.AgreementProposal = new ContextBrainAgreementProposal(side, totalVotes,
                    review.Close, winner.Stop, winner.Target, winner.Name, review.Time, Instrument.FullName,
                    reasonSummary,
                    side > 0 ? review.LongEntryReasons : review.ShortEntryReasons,
                    side > 0 ? review.LongEntryContext : review.ShortEntryContext);
            if (totalVotes < AgreementMinimumVotes) return;
            double stop = AgreementUseMatchedBracket ? winner.Stop : AgreementFixedStopPoints;
            double target = AgreementUseMatchedBracket ? winner.Target : AgreementFixedTargetPoints;
            review.AgreementVotes = totalVotes;
            review.AgreementEntry = review.Close;
            review.AgreementStop = Instrument.MasterInstrument.RoundToTickSize(review.Close - side * stop);
            review.AgreementTarget = Instrument.MasterInstrument.RoundToTickSize(review.Close + side * target);
            review.AgreementWinner = winner.Name;
            if (SaveReviewJournal) review.AgreementMatches = string.Join(" | ", matched.Select(rule => rule.Name));
            lock (_visualLock) _agreementMarks.Add(review);
        }

        private ulong ReadAgreementFeatures(BarReview review, ContextBrainSnapshot snap, int side,
            DeepEffortsEngine.CandidateAudit audit, out bool knownWall)
        {
            var tape = review.Tape;
            var sources = new HashSet<string>((audit?.Sources ?? "").Split(',').Select(source => source.Trim()), StringComparer.Ordinal);
            bool lightning;
            lock (_visualLock)
                lightning = _chartMarkers.Any(marker => marker.BarIdx == review.Bar && marker.Kind == MarkerKind.Sweep
                    && marker.IsBull == (side > 0));

            ulong features = 0;
            if (audit?.Pattern == "EXHAUST") features |= 0x1UL; // EXHAUST
            if (Math.Sign(review.Delta) == -side) features |= 0x2UL; // Opposing delta
            if (Math.Sign(review.Delta) == side) features |= 0x4UL; // Agreeing delta
            double wallPrice = side > 0 ? snap.RealisticUpTarget : snap.RealisticDownTarget;
            long wallSize = side > 0 ? snap.RealisticUpTargetSize : snap.RealisticDownTargetSize;
            double wallDistance = (wallPrice - review.Close) * side;
            knownWall = snap.HasLiveL2 && snap.IsDepthRecent(review.Time) && wallPrice > 0 && wallSize > 0
                && wallDistance >= MinScalpTargetPts && wallDistance <= MaxScalpTargetPts;
            if (knownWall) features |= 0x8UL; // Known L2 target
            if (tape?.Fast == true) features |= 0x10UL; // Fast tape
            if (tape?.Fast == true && tape.Acceleration >= 1.5) features |= 0x20UL; // Fast + acceleration 1.5x
            if (tape?.PhaseRatio >= 1.8) features |= 0x40UL; // Phase pace 1.8+
            if (tape?.Fast == true && tape.Streak >= 2) features |= 0x80UL; // Fast streak 2+
            if (tape?.Fast == true && tape.Response == "Progress" && tape.Direction == side) features |= 0x100UL; // Fast aligned progress
            if (tape?.Fast == true && tape.Response == "Stall" && tape.Direction == -side) features |= 0x200UL; // Fast directional stall
            if (tape?.TicksPerHundredContracts <= 2) features |= 0x400UL; // Tape low progress
            if (audit?.Score >=  8) features |= 0x800UL; // Score 8+
            if (audit?.CvdPoints >=  3) features |= 0x1000UL; // CVD points 3+
            if (snap.AllowedDirection == side) features |= 0x2000UL; // Brain aligned
            if (snap.AllowedDirection == -side) features |= 0x4000UL; // Brain opposite
            if (lightning) features |= 0x8000UL; // Lightning agrees
            if ((side > 0 ? review.HeavyBid : review.HeavyAsk) > 0) features |= 0x10000UL; // Heavy absorption same bar
            if (snap.Regime == ContextBrainRegime.FailedAuctionDown) features |= 0x20000UL; // FailedAuctionDown
            if (snap.Regime == ContextBrainRegime.FailedAuctionUp) features |= 0x40000UL; // FailedAuctionUp
            if (snap.Regime == ContextBrainRegime.TrendDown) features |= 0x80000UL; // TrendDown
            if (snap.Regime == ContextBrainRegime.RangeRotation) features |= 0x100000UL; // RangeRotation
            if (sources.Contains("ProfileVal")) features |= 0x200000UL; // Zone ProfileVal
            if (sources.Contains("ProfilePoc")) features |= 0x400000UL; // Zone ProfilePoc
            if (sources.Contains("EFF None")) features |= 0x800000UL; // Zone EFF None
            if (sources.Contains("EFF Imbalance")) features |= 0x1000000UL; // Zone EFF Imbalance
            if (sources.Contains("Imbalance")) features |= 0x2000000UL; // Zone Imbalance
            if (sources.Contains("Absorption")) features |= 0x4000000UL; // Zone Absorption
            if (sources.Contains("Hvn")) features |= 0x8000000UL; // Zone Hvn
            if (sources.Contains("VwapBand")) features |= 0x10000000UL; // Zone VwapBand

            return features;
        }

        private void DrawAgreementSignals(ChartControl chart, ChartScale scale, float right)
        {
            BarReview[] visible;
            ChartMarker[] nearby;
            BarReview[] nearbyEfforts;
            lock (_visualLock)
            {
                visible = _agreementMarks.Where(mark => mark.Bar >= ChartBars.FromIndex - AgreementBracketBars
                    && mark.Bar <= ChartBars.ToIndex).ToArray();
                nearby = _chartMarkers.Where(mark => mark.BarIdx >= ChartBars.FromIndex && mark.BarIdx <= ChartBars.ToIndex
                    && MarkerPriority(mark) > 0).ToArray();
                nearbyEfforts = ShowDeepEffortSignals
                    ? _reviews.Values.Where(review => review.Bar >= ChartBars.FromIndex && review.Bar <= ChartBars.ToIndex
                        && review.EffortLabel != null).ToArray()
                    : Array.Empty<BarReview>();
            }
            if (visible.Length == 0) return;

            using (var format = _titleFont.ToDirectWriteTextFormat())
            using (var gold = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(255, 216, 110, 255)))
            using (var leaderDash = new StrokeStyle(RenderTarget.Factory, new StrokeStyleProperties { DashStyle = SharpDX.Direct2D1.DashStyle.Dash }))
            using (var dark = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(19, 22, 31, 255)))
            using (var profit = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(48, 214, 167, 64)))
            using (var risk = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(255, 91, 119, 64)))
            {
                format.TextAlignment = SharpDX.DirectWrite.TextAlignment.Center;
                format.ParagraphAlignment = SharpDX.DirectWrite.ParagraphAlignment.Center;
                float left = ChartPanel.X, top = ChartPanel.Y, bottom = top + ChartPanel.H;
                if (right - left < 120 || bottom - top < 28) return;
                var occupied = new List<RectangleF>();
                foreach (var marker in nearby)
                    Reserve(marker.BarIdx, marker.Price, 46, 40);
                foreach (var effort in nearbyEfforts)
                    Reserve(effort.Bar, effort.EffortScore > 0 ? effort.Low : effort.High, 70, 91);

                void Reserve(int bar, double price, float halfWidth, float halfHeight)
                {
                    float x = chart.GetXByBarIndex(ChartBars, bar), y = scale.GetYByValue(price);
                    occupied.Add(new RectangleF(x - halfWidth, y - halfHeight, halfWidth * 2, halfHeight * 2));
                }

                foreach (var mark in visible)
                {
                    bool buy = mark.EffortScore > 0;
                    float x = chart.GetXByBarIndex(ChartBars, mark.Bar);
                    float spacing = Math.Max(4, x - chart.GetXByBarIndex(ChartBars, Math.Max(0, mark.Bar - 1)));
                    float end = Math.Min(right, x + spacing * AgreementBracketBars);
                    if (ShowAgreementBracket && end > Math.Max(left, x))
                    {
                        float entry = scale.GetYByValue(mark.AgreementEntry);
                        DrawArea(scale.GetYByValue(mark.AgreementTarget), profit, "TP " + mark.AgreementTarget.ToString("0.00"));
                        DrawArea(scale.GetYByValue(mark.AgreementStop), risk, "SL " + mark.AgreementStop.ToString("0.00"));
                        if (entry >= top && entry <= bottom)
                            RenderTarget.DrawLine(new Vector2(Math.Max(left, x), entry), new Vector2(end, entry), gold);

                        void DrawArea(float edge, SharpDX.Direct2D1.Brush fill, string text)
                        {
                            float a = Math.Max(top, Math.Min(entry, edge)), b = Math.Min(bottom, Math.Max(entry, edge));
                            if (b <= a) return;
                            float start = Math.Max(left, x);
                            RenderTarget.FillRectangle(new SharpDX.RectangleF(start, a, end - start, b - a), fill);
                            if (edge >= top && edge <= bottom)
                                RenderTarget.DrawText(text, format, new SharpDX.RectangleF(Math.Max(left, end - 100), Math.Min(bottom - 20, Math.Max(top, edge - 10)), 100, 20), gold);
                        }
                    }
                    if (x < left || x > right) continue;
                    float y = scale.GetYByValue(buy ? mark.Low : mark.High);
                    if (y < top || y > bottom) continue;
                    const float width = 112, height = 25;
                    bool placed = false;
                    for (int lane = 0; lane < 14 && !placed; lane++)
                    {
                        bool below = lane < 7 ? buy : !buy;
                        float offset = 56 + (lane % 7) * 28;
                        float labelY = below ? y + offset : y - offset - height;
                        if (labelY < top || labelY + height > bottom) continue;
                        for (int column = 0; column < 3; column++)
                        {
                            float shift = column == 0 ? 0 : column == 1 ? -66 : 66;
                            float labelX = Math.Max(left, Math.Min(right - width, x - width / 2 + shift));
                            var box = new RectangleF(labelX, labelY, width, height);
                            if (occupied.Any(r => r.Left < box.Right + 3 && r.Right > box.Left - 3
                                && r.Top < box.Bottom + 3 && r.Bottom > box.Top - 3)) continue;
                            occupied.Add(box);
                            float candleEdge = scale.GetYByValue(below ? mark.Low : mark.High);
                            RenderTarget.DrawLine(new Vector2(x, candleEdge),
                                new Vector2(labelX + width / 2, below ? box.Top : box.Bottom), gold, 1.35f, leaderDash);
                            RenderTarget.FillRectangle(box, dark);
                            RenderTarget.DrawRectangle(box, gold, 1.6f);
                            RenderTarget.DrawText("★ " + mark.AgreementVotes + (buy ? "  LONG" : "  SHORT"), format, box, gold);
                            placed = true;
                            break;
                        }
                    }
                    if (!placed)
                    {
                        float glyphY = Math.Max(top, Math.Min(bottom - 16, y + (buy ? 7 : -23)));
                        var glyph = new RectangleF(Math.Max(left, Math.Min(right - 16, x - 8)), glyphY, 16, 16);
                        RenderTarget.FillRectangle(glyph, dark);
                        RenderTarget.DrawText("★", format, glyph, gold);
                    }
                }
            }
        }

        private struct ReversalQuote
        {
            public DateTime Time;
            public double Bid, Ask;
            public long BidSize, AskSize;
        }

        private readonly LinkedList<ReversalQuote> _reversalQuotes = new LinkedList<ReversalQuote>();

        // Call under _bookLock after the DOM state has been updated.
        private void RecordReversalQuote(DateTime time)
        {
            if (!ShowExperimentalBboReversal || time == DateTime.MinValue) return;
            var latest = _reversalQuotes.Last;
            if (latest != null && time < latest.Value.Time)
            {
                if ((latest.Value.Time - time).TotalSeconds <= 2) return;
                _reversalQuotes.Clear();
                latest = null;
            }
            DomRow bid = _liveBids.Count > 0 ? _liveBids[0] : null;
            DomRow ask = _liveAsks.Count > 0 ? _liveAsks[0] : null;
            bool valid = bid != null && ask != null && bid.Price > 0 && ask.Price > bid.Price
                && bid.Volume > 0 && ask.Volume > 0
                && ContextBrainSnapshot.IsDepthRecent(time, _lastBidDepthTime, _lastAskDepthTime);
            var quote = new ReversalQuote
            {
                Time = time, Bid = valid ? bid.Price : 0, Ask = valid ? ask.Price : 0,
                BidSize = valid ? bid.Volume : 0, AskSize = valid ? ask.Volume : 0
            };
            if (latest != null && latest.Value.Time == time) latest.Value = quote;
            else _reversalQuotes.AddLast(quote);
            while (_reversalQuotes.First != null && (_reversalQuotes.Count > 16384
                || (time - _reversalQuotes.First.Value.Time).TotalSeconds > 12))
                _reversalQuotes.RemoveFirst();
        }

        private ReversalQuote FindReversalQuote(DateTime cutoff)
        {
            for (var quote = _reversalQuotes.Last; quote != null; quote = quote.Previous)
                if (quote.Value.Time < cutoff)
                    return (cutoff - quote.Value.Time).TotalSeconds <= 1 ? quote.Value : default(ReversalQuote);
            return default(ReversalQuote);
        }

        private void EvaluateExperimentalBboReversal(BarReview review, ContextBrainRegime regime)
        {
            if (!ShowExperimentalBboReversal || review == null || regime != ContextBrainRegime.RangeRotation
                || review.EffortLabel == null) return;
            int side = Math.Sign(review.EffortScore);
            if (side == 0 || Math.Sign(review.Delta) != -side) return;
            var candidate = side > 0 ? review.BullAudit : review.BearAudit;
            if (candidate?.Pattern != "EXHAUST" || candidate.Decision != "Eligible") return;

            ReversalQuote current, previous;
            lock (_bookLock)
            {
                bool exactReplay = UseDatabentoReplay && _replayBboReader != null;
                review.ExperimentalBboSource = exactReplay ? "Databento BBO " + _replayBboResolution + " ms"
                    : UseDatabentoReplay ? "Databento depth 1 s" : "Market depth callbacks";
                current = exactReplay ? ReadReplayBbo(review.Time) : FindReversalQuote(review.Time);
                previous = exactReplay ? ReadReplayBbo(review.Time.AddSeconds(-5)) : FindReversalQuote(review.Time.AddSeconds(-5));
            }
            review.ExperimentalBboStatus = "Unavailable";
            if (current.Bid <= 0 || previous.Bid <= 0) return;
            double total = (double)current.BidSize + current.AskSize;
            review.ExperimentalBboMidTicks = ((current.Bid + current.Ask) - (previous.Bid + previous.Ask))
                * side / (2 * TickSize);
            review.ExperimentalBboImbalance = (current.BidSize - (double)current.AskSize) * side / total;
            review.ExperimentalBboStatus = review.ExperimentalBboMidTicks >= 2 && review.ExperimentalBboImbalance >= 0.10
                ? "Confirmed" : "Unconfirmed";
        }


        #region Live Tape and Market Depth

        protected override void OnMarketData(MarketDataEventArgs e)
        {
            if (TickSize <= 0) return;
            if (UseDatabentoReplay && State == State.Realtime && e.MarketDataType == MarketDataType.Last && Connection.PlaybackConnection != null)
                UpdateDatabentoReplay(e.Time, e.Price);
            var wire = _wireAuditQueue;
            if (wire != null && (FullRawMarketJournal || e.MarketDataType == MarketDataType.Last
                || (CapturePlaybackQuotes && (e.MarketDataType == MarketDataType.Bid || e.MarketDataType == MarketDataType.Ask))))
                QueueWire(new WireAuditRow
                {
                    Kind = e.MarketDataType == MarketDataType.Last ? "Trade" : "Quote",
                    MarketTime = e.Time, Bar = _currentBarIdx, Price = e.Price, Volume = e.Volume,
                    Bid = e.Bid, Ask = e.Ask, Side = e.MarketDataType.ToString()
                });
            if (e.MarketDataType == MarketDataType.Bid) { lock (_bookLock) { _bestBidPrice = e.Price; } return; }
            if (e.MarketDataType == MarketDataType.Ask) { lock (_bookLock) { _bestAskPrice = e.Price; } return; }
            if (e.MarketDataType != MarketDataType.Last) return;

            bool urgentRefresh = false;
            var pendingMarkers = new List<ChartMarker>();
            var pendingZones   = new List<Tuple<double, double, bool, bool, string>>();
            var stopProfileAdd = new List<Tuple<long, long, bool>>();

            lock (_bookLock)
            {
                double prevPrice = _lastPrice;
                _lastPrice       = e.Price;
                if (e.Time > _lastMarketTime) _lastMarketTime = e.Time;

                long tk = (long)Math.Round(e.Price / TickSize);
                long prevExec; _recentTradedByTick.TryGetValue(tk, out prevExec);
                _recentTradedByTick[tk] = prevExec + e.Volume;

                int side = 0;
                if (_bestAskPrice > 0 && e.Price >= _bestAskPrice) side = 1;
                else if (_bestBidPrice > 0 && e.Price <= _bestBidPrice) side = -1;
                else if (prevPrice > 0) side = e.Price > prevPrice ? 1 : (e.Price < prevPrice ? -1 : 0);

                // --- 1. UPGRADED ICEBERG & WALL ABSORPTION DETECTOR ---
                if (side != 0)
                {
                    long memKey = (side == -1) ? tk : -tk;
                    TrackedWall resting;
                    if (_wallMemory.TryGetValue(memKey, out resting) && resting.IsInLiveBook)
                    {
                        resting.ExecutedAtPrice += e.Volume;
                        resting.LastTradeTime    = e.Time;
                        long displayed    = Math.Max(1, resting.CurrentSize);
                        bool isPassiveBuy = (side == -1);

                        bool reloadConfirmed = resting.ReloadCount >= 1 && resting.ExecutedAtPrice >= IcebergMinContracts && resting.ExecutedAtPrice > resting.PeakSize;
                        bool ratioConfirmed  = resting.ExecutedAtPrice >= IcebergMinContracts && resting.ExecutedAtPrice >= displayed * IcebergRatio && resting.CurrentSize >= 2;

                        if (!resting.IcebergFlagged && (reloadConfirmed || ratioConfirmed))
                        {
                            resting.IcebergFlagged = true;
                            string pillTag = isPassiveBuy ? $"{resting.ExecutedAtPrice}+ B" : $"{resting.ExecutedAtPrice}+ S";

                            TriggerL2OrderEvent(
                                isPassiveBuy ? L2OrderFlowEventType.BuyIceberg : L2OrderFlowEventType.SellIceberg, e.Price,
                                isPassiveBuy
                                    ? $"ICEBERG BUY  •  {resting.ExecutedAtPrice} filled (R{resting.ReloadCount}) @ {e.Price:0.00}"
                                    : $"ICEBERG SELL  •  {resting.ExecutedAtPrice} filled (R{resting.ReloadCount}) @ {e.Price:0.00}", e.Time);

                            RecordAlgoWave(isPassiveBuy ? 1 : -1, e.Time);
                            pendingMarkers.Add(new ChartMarker { BarIdx = _currentBarIdx, Price = e.Price, IsBull = isPassiveBuy, Kind = MarkerKind.Iceberg, CustomTag = pillTag });
                            pendingZones.Add(Tuple.Create(e.Price + TickSize * 3, e.Price - TickSize * 3, isPassiveBuy, true, pillTag));
                            urgentRefresh = true;
                        }
                        else if (!resting.AbsorbFlagged && !resting.IcebergFlagged && resting.PeakSize >= AdaptiveWallFloor
                            && resting.ExecutedAtPrice >= Math.Max(16, AdaptiveWallFloor * 1.4)
                            && resting.CurrentSize >= Math.Max(3, resting.PeakSize * 0.35))
                        {
                            resting.AbsorbFlagged = true;
                            pendingMarkers.Add(new ChartMarker
                            {
                                BarIdx = _currentBarIdx, Price = e.Price, IsBull = isPassiveBuy,
                                Kind = MarkerKind.HeatmapWallAbsorb, CustomTag = $"{resting.ExecutedAtPrice}"
                            });
                        }
                    }
                    else if (_wallMemory.TryGetValue(memKey, out resting) && !resting.IsInLiveBook)
                    {
                        resting.ExecutedAtPrice += e.Volume;
                    }
                }

                // --- 2. STOP RUN CASCADE DETECTOR (Tholvi-style 8s Extreme + 250ms Cascade) ---
                if (side != 0)
                {
                    while (_recentTicks8s.Count > 0 && (e.Time - _recentTicks8s.Peek().Time).TotalSeconds > 8.0)
                        _recentTicks8s.Dequeue();

                    bool broke8sExtreme = false;
                    if (_recentTicks8s.Count >= 4)
                    {
                        long min8 = long.MaxValue, max8 = long.MinValue;
                        foreach (var rt in _recentTicks8s) { if (rt.TickKey < min8) min8 = rt.TickKey; if (rt.TickKey > max8) max8 = rt.TickKey; }
                        broke8sExtreme = (side == 1) ? (tk > max8) : (tk < min8);
                    }
                    _recentTicks8s.Enqueue(new RecentTick8s { Time = e.Time, TickKey = tk });

                    bool isBuy = (side == 1);
                    bool continuesBurst = _stopBurst.Active
                        && _stopBurst.IsBuy == isBuy
                        && (e.Time - _stopBurst.LastTime).TotalMilliseconds <= 260.0
                        && (isBuy ? (tk >= _stopBurst.ExtremeTick - 1) : (tk <= _stopBurst.ExtremeTick + 1));

                    if (!continuesBurst)
                    {
                        _stopBurst.Reset();
                        _stopBurst.Active      = true;
                        _stopBurst.IsBuy       = isBuy;
                        _stopBurst.StartTick   = tk;
                        _stopBurst.ExtremeTick = tk;
                    }

                    _stopBurst.LastTime = e.Time;
                    if (isBuy && tk > _stopBurst.ExtremeTick)  _stopBurst.ExtremeTick = tk;
                    if (!isBuy && tk < _stopBurst.ExtremeTick) _stopBurst.ExtremeTick = tk;
                    _stopBurst.TotalVol += e.Volume;
                    _stopBurst.ClearedTicks.Add(tk);
                    if (broke8sExtreme) _stopBurst.BrokeExtreme = true;

                    long pv; _stopBurst.VolByTick.TryGetValue(tk, out pv); _stopBurst.VolByTick[tk] = pv + e.Volume;

                    int ticksMoved = (int)Math.Abs(_stopBurst.ExtremeTick - _stopBurst.StartTick) + 1;
                    bool stopRunQualified = _stopBurst.TotalVol >= StopRunMinVolume
                        && (ticksMoved >= StopRunMinTicks || (_stopBurst.BrokeExtreme && _stopBurst.ClearedTicks.Count >= 2));

                    if (stopRunQualified && (e.Time - _lastStopRunTime).TotalSeconds >= 3.0)
                    {
                        _lastStopRunTime = e.Time;
                        if (State == State.Realtime && Bars.BarsSeries.BarsType is NinjaTrader.NinjaScript.BarsTypes.VolumetricBarsType)
                            _pendingStopRuns.Enqueue((e.Time, isBuy ? 1 : -1));

                        foreach (var kvp in _stopBurst.VolByTick)
                            stopProfileAdd.Add(Tuple.Create(kvp.Key, kvp.Value, isBuy));

                        TriggerL2OrderEvent(
                            isBuy ? L2OrderFlowEventType.BuyStopRun : L2OrderFlowEventType.SellStopRun, e.Price,
                            isBuy
                                ? $"STOP RUN ▲  •  {_stopBurst.TotalVol} cts ({ticksMoved}t cascade) @ {e.Price:0.00}"
                                : $"STOP RUN ▼  •  {_stopBurst.TotalVol} cts ({ticksMoved}t cascade) @ {e.Price:0.00}", e.Time);

                        RecordAlgoWave(isBuy ? 1 : -1, e.Time);
                        pendingMarkers.Add(new ChartMarker
                        {
                            BarIdx = _currentBarIdx, Price = e.Price, IsBull = isBuy,
                            Kind = MarkerKind.StopRun, CustomTag = isBuy ? $"STOP ▲ {_stopBurst.TotalVol}" : $"STOP ▼ {_stopBurst.TotalVol}"
                        });
                        _stopBurst.Reset();
                        urgentRefresh = true;
                    }
                }

                // --- 3. AGGRESSIVE SWEEP & INSTITUTIONAL ALGO RADAR ---
                if (side != 0)
                {
                    _tapeBurstWindow.Enqueue(new TapeBurstItem { Time = e.Time, Price = e.Price, Volume = e.Volume, Side = side });
                    while (_tapeBurstWindow.Count > 0 && (e.Time - _tapeBurstWindow.Peek().Time).TotalMilliseconds > 450)
                        _tapeBurstWindow.Dequeue();

                    if (_tapeBurstWindow.Count >= 4)
                    {
                        long buyVol = 0, sellVol = 0;
                        double minBuyPx = double.MaxValue, maxBuyPx = double.MinValue, minSellPx = double.MaxValue, maxSellPx = double.MinValue;
                        foreach (var it in _tapeBurstWindow)
                        {
                            if (it.Side == 1)      { buyVol  += it.Volume; if (it.Price < minBuyPx)  minBuyPx  = it.Price; if (it.Price > maxBuyPx)  maxBuyPx  = it.Price; }
                            else if (it.Side == -1){ sellVol += it.Volume; if (it.Price < minSellPx) minSellPx = it.Price; if (it.Price > maxSellPx) maxSellPx = it.Price; }
                        }

                        int buyTicks  = maxBuyPx > minBuyPx ? (int)Math.Round((maxBuyPx - minBuyPx) / TickSize) : 0;
                        int sellTicks = maxSellPx > minSellPx ? (int)Math.Round((maxSellPx - minSellPx) / TickSize) : 0;

                        if ((e.Time - _lastAlgoWaveTime).TotalSeconds >= 2.5)
                        {
                            if (buyTicks >= 3 && buyVol >= 18 && buyVol > sellVol * 2.0)       RecordAlgoWave(1, e.Time);
                            else if (sellTicks >= 3 && sellVol >= 18 && sellVol > buyVol * 2.0) RecordAlgoWave(-1, e.Time);
                        }

                        if ((e.Time - _lastSweepTriggerTime).TotalSeconds >= 4.0)
                        {
                            if (buyTicks >= 4 && buyVol >= 25 && buyVol > sellVol * 2.5)
                            {
                                _lastSweepTriggerTime = e.Time;
                                TriggerL2OrderEvent(L2OrderFlowEventType.AggressiveBuySweep, e.Price, $"AGG BUY SWEEP  •  Cleared {buyTicks}t ({buyVol} cts) @ {e.Price:0.00}", e.Time);
                                if (ShowAggSweepChevrons) pendingMarkers.Add(new ChartMarker { BarIdx = _currentBarIdx, Price = e.Price, IsBull = true, Kind = MarkerKind.AggressiveSweep });
                                urgentRefresh = true;
                            }
                            else if (sellTicks >= 4 && sellVol >= 25 && sellVol > buyVol * 2.5)
                            {
                                _lastSweepTriggerTime = e.Time;
                                TriggerL2OrderEvent(L2OrderFlowEventType.AggressiveSellSweep, e.Price, $"AGG SELL SWEEP  •  Cleared {sellTicks}t ({sellVol} cts) @ {e.Price:0.00}", e.Time);
                                if (ShowAggSweepChevrons) pendingMarkers.Add(new ChartMarker { BarIdx = _currentBarIdx, Price = e.Price, IsBull = false, Kind = MarkerKind.AggressiveSweep });
                                urgentRefresh = true;
                            }
                        }
                    }
                }

                PruneAlgoWaves(e.Time);
                _bookDirty = true;
            }

            // Commit visual items & Stop Profile outside _bookLock
            if (stopProfileAdd.Count > 0)
            {
                lock (_visualLock)
                {
                    for (int i = 0; i < stopProfileAdd.Count; i++)
                    {
                        var sp = stopProfileAdd[i];
                        var dict = sp.Item3 ? _stopProfileBuy : _stopProfileSell;
                        long cur; dict.TryGetValue(sp.Item1, out cur); dict[sp.Item1] = cur + sp.Item2;
                    }
                }
            }

            for (int i = 0; i < pendingMarkers.Count; i++)
                AddChartMarker(pendingMarkers[i].BarIdx, pendingMarkers[i].Price, pendingMarkers[i].IsBull, pendingMarkers[i].Kind, pendingMarkers[i].CustomTag, false);
            for (int i = 0; i < pendingZones.Count; i++)
                SpawnPersistentZone(_currentBarIdx, pendingZones[i].Item1, pendingZones[i].Item2, pendingZones[i].Item3, pendingZones[i].Item4, pendingZones[i].Item5);

            if (urgentRefresh) { _lastL2AnalysisUtc = DateTime.UtcNow; AnalyzeDeepL2AndPublish(); QueueDepthChartRefresh(); }
            else               { MaybeProcessLiveL2(e.Time); }
        }

        private void RecordAlgoWave(int dir, DateTime mktTime)
        {
            _lastAlgoWaveTime = mktTime;
            _algoWaves.Enqueue(new AlgoWaveEvent { Time = mktTime, Dir = dir });
            PruneAlgoWaves(mktTime);
        }

        private void PruneAlgoWaves(DateTime mktTime)
        {
            while (_algoWaves.Count > 0 && (mktTime - _algoWaves.Peek().Time).TotalSeconds > 50.0) _algoWaves.Dequeue();

            int buyCount = 0, sellCount = 0;
            foreach (var w in _algoWaves) { if (w.Dir == 1) buyCount++; else if (w.Dir == -1) sellCount++; }

            if (buyCount >= 2 && buyCount >= sellCount + 2)
            {
                _algoPressureDir = 1; _algoWaveCount = buyCount;
                _algoRadarText   = $"ALGOS: BUYING ({(buyCount >= 4 ? "STRONG" : "ACTIVE")}) x{buyCount}";
            }
            else if (sellCount >= 2 && sellCount >= buyCount + 2)
            {
                _algoPressureDir = -1; _algoWaveCount = sellCount;
                _algoRadarText   = $"ALGOS: SELLING ({(sellCount >= 4 ? "STRONG" : "ACTIVE")}) x{sellCount}";
            }
            else { _algoPressureDir = 0; _algoWaveCount = 0; _algoRadarText = "ALGOS: NEUTRAL"; }
        }

        protected override void OnMarketDepth(MarketDepthEventArgs e)
        {
            if (UseDatabentoReplay || TickSize <= 0 || e.Position < 0 || e.Position > 2500) return;
            if (_wireAuditQueue != null)
                QueueWire(new WireAuditRow
                {
                    Kind = "Depth", MarketTime = e.Time, Bar = _currentBarIdx, Price = e.Price,
                    Volume = e.Volume, Position = e.Position, Side = e.MarketDataType.ToString(),
                    Operation = e.Operation.ToString()
                });

            lock (_bookLock)
            {
                List<DomRow> ladder = (e.MarketDataType == MarketDataType.Bid) ? _liveBids :
                                      (e.MarketDataType == MarketDataType.Ask) ? _liveAsks : null;
                if (ladder == null) return;
                RecordReviewDepth(e, ladder);

                _depthEventCount++;
                if (e.Time > _lastMarketTime) _lastMarketTime = e.Time;
                if (e.MarketDataType == MarketDataType.Bid && e.Time > _lastBidDepthTime)
                    _lastBidDepthTime = e.Time;
                else if (e.MarketDataType == MarketDataType.Ask && e.Time > _lastAskDepthTime)
                    _lastAskDepthTime = e.Time;

                // 800ms Reload Iceberg Watch on immediate Bid/Ask updates
                if (e.Price > 0)
                {
                    long tk  = (long)Math.Round(e.Price / TickSize);
                    long key = (e.MarketDataType == MarketDataType.Bid) ? tk : -tk;
                    TrackedWall tw;
                    if (_wallMemory.TryGetValue(key, out tw) && (e.Time - tw.LastTradeTime).TotalMilliseconds <= 800.0)
                    {
                        if (e.Volume < tw.CurrentSize && tw.CurrentSize > 0) tw.SawDepletion = true;
                        else if (tw.SawDepletion && e.Volume > tw.CurrentSize && e.Volume > 0)
                        {
                            tw.ReloadCount++;
                            tw.ReloadedContracts += (e.Volume - tw.CurrentSize);
                            tw.SawDepletion = false;
                        }
                    }
                }

                if (e.Operation == Operation.Add)
                {
                    while (ladder.Count < e.Position) ladder.Add(new DomRow());
                    if (e.Position == ladder.Count) ladder.Add(new DomRow { Price = e.Price, Volume = e.Volume });
                    else                            ladder.Insert(e.Position, new DomRow { Price = e.Price, Volume = e.Volume });
                }
                else if (e.Operation == Operation.Update)
                {
                    while (ladder.Count <= e.Position) ladder.Add(new DomRow());
                    ladder[e.Position].Price = e.Price; ladder[e.Position].Volume = e.Volume;
                }
                else if (e.Operation == Operation.Remove)
                {
                    if (e.Position < ladder.Count) ladder.RemoveAt(e.Position);
                }

                if (e.Position == 0 && e.Price > 0)
                {
                    if (e.MarketDataType == MarketDataType.Bid) _bestBidPrice = e.Price;
                    else                                        _bestAskPrice = e.Price;
                }

                if (e.Position == 0) RecordReversalQuote(e.Time);
                _bookDirty = true;
            }

            MaybeProcessLiveL2(e.Time);
        }

        private int depthRefreshPending;

        private void QueueDepthChartRefresh()
        {
            if (SkipPlaybackGraphics) return;
            var dispatcher = ChartControl?.Dispatcher;
            if (dispatcher == null || dispatcher.HasShutdownStarted
                || System.Threading.Interlocked.Exchange(ref depthRefreshPending, 1) != 0) return;
            dispatcher.InvokeAsync(() =>
            {
                if (State == State.Terminated)
                {
                    System.Threading.Interlocked.Exchange(ref depthRefreshPending, 0);
                    return;
                }
                var timer = new System.Windows.Threading.DispatcherTimer(
                    System.Windows.Threading.DispatcherPriority.Background, dispatcher)
                { Interval = TimeSpan.FromMilliseconds(33) };
                timer.Tick += (_, __) =>
                {
                    timer.Stop();
                    System.Threading.Interlocked.Exchange(ref depthRefreshPending, 0);
                    if (State != State.Terminated && !SkipPlaybackGraphics) ForceRefresh();
                };
                timer.Start();
            }, System.Windows.Threading.DispatcherPriority.Background);
        }

        private void MaybeProcessLiveL2(DateTime marketTime)
        {
            var snap = _snapshot;
            bool expired = snap.HasLiveL2 && !snap.IsDepthRecent(marketTime);
            if (!_bookDirty && !expired) return;
            int throttleMs = PerformanceMode ? 350 : 180;
            DateTime nowUtc = DateTime.UtcNow;
            if (!expired && (nowUtc - _lastL2AnalysisUtc).TotalMilliseconds < throttleMs) return;
            _lastL2AnalysisUtc = nowUtc;
            AnalyzeDeepL2AndPublish();
            QueueDepthChartRefresh();
        }

        private void TriggerL2OrderEvent(L2OrderFlowEventType evType, double price, string text, DateTime mktTime)
        {
            _activeL2EventType = evType; _activeL2EventPrice = price; _activeL2EventText = text;
            _l2EventExpiry = mktTime.AddSeconds(12);
        }

        private int ConsumeStopRunForBar(DateTime barTime, DateTime sessionBegin)
        {
            int direction = 0;

            lock (_bookLock)
            {
                // The last eligible burst wins when several arrive before one bar update.
                while (_pendingStopRuns.Count > 0 && _pendingStopRuns.Peek().MarketTime <= barTime)
                {
                    var burst = _pendingStopRuns.Dequeue();
                    if (burst.MarketTime >= sessionBegin)
                        direction = burst.Direction;
                }
            }

            return direction;
        }
        #endregion

        #region Bar-by-Bar Context, Zone Reactions & Auto 50% Retest
        protected override void OnBarUpdate()
        {
            _currentBarIdx           = CurrentBar;
            if (UseDatabentoReplay && State == State.Historical)
                UpdateDatabentoReplay(Time[0], Close[0]);
            _regimeSeries[0]         = 0;
            _allowedDirSeries[0]     = 2;
            _structureSeries[0]      = 0;
            _earlyAbsSeries[0]       = 0;
            _retest50SignalSeries[0] = 0;
            _zoneReactionSeries[0]   = 0;
            _stopRunSeries[0]        = 0;
            _analyticalSignal[0]      = 0;
            _lastStructureEvent      = 0;

            if (_zoneRxnDecayBars > 0 && --_zoneRxnDecayBars == 0)
            { _lastZoneRxnDir = 0; _lastZoneRxnPx = 0; _lastZoneRxnStar = false; }
            if (_setupBannerDecayBars > 0 && --_setupBannerDecayBars == 0)
            { _activeSetupBanner = string.Empty; }

            var volType = Bars.BarsSeries.BarsType as NinjaTrader.NinjaScript.BarsTypes.VolumetricBarsType;
            if (volType == null) return;

            bool isSessionStart = CurrentBar == 0 || Bars.IsFirstBarOfSession;
            if (State == State.Realtime)
            {
                DateTime barTime = Time[0];
                if (isSessionStart || _stopRunSessionBegin == DateTime.MinValue)
                {
                    bool includesEndTimeStamp = BarsPeriod.BaseBarsPeriodType == BarsPeriodType.Minute
                        || BarsPeriod.BaseBarsPeriodType == BarsPeriodType.Second;
                    _stopRunSessionBegin = _stopRunSessionIterator.GetNextSession(barTime, includesEndTimeStamp)
                        ? _stopRunSessionIterator.ActualSessionBegin
                        : DateTime.MaxValue;
                }

                _stopRunSeries[0] = ConsumeStopRunForBar(barTime, _stopRunSessionBegin);
            }

            if (_lastPrice <= 0 || State == State.Historical) _lastPrice = Close[0];

            // 1. Session Transition & Virgin POC Archiving
            if (isSessionStart)
            {
                lock (_visualLock)
                {
                    if (_volProfile.Count > 0)
                        _closedVolumeProfiles.Add(BuildVolumeProfile(CurrentBar - 1));
                    _currentVolumeProfile = null;
                }
                if (CurrentBar > 0 && _sessionHigh > _sessionLow)
                {
                    _priorPoc = _sessionPoc; _priorVah = _sessionVah; _priorVal = _sessionVal; _priorClose = Close[1];
                    _recentSessionRanges.Enqueue(_sessionHigh - _sessionLow);
                    if (_recentSessionRanges.Count > 10) _recentSessionRanges.Dequeue();
                    if (_sessionPoc > 0) ArchiveVirginPoc(_sessionStartBarIdx, CurrentBar - 1, _sessionPoc);
                }

                _volProfile.Clear(); _deltaProfile.Clear(); _tpoProfile.Clear();
                _swingHighs.Clear(); _swingLows.Clear(); _recentBarSecs.Clear();
                lock (_visualLock) { _stopProfileBuy.Clear(); _stopProfileSell.Clear(); }

                _sessionStartBarIdx = CurrentBar; _sessionOpen = Open[0]; _sessionHigh = High[0]; _sessionLow = Low[0];
                _sessionPoc = Close[0]; _sessionVah = High[0]; _sessionVal = Low[0];
                _ibActive = false; _ibCompleted = false; _ibHigh = 0; _ibLow = 0; _poorHigh = 0; _poorLow = 0;
                _vwapSumPV = 0; _vwapSumV = 0; _vwapSumP2V = 0; _sessionSecSum = 0; _sessionBarCount = 0;
                _barsAcceptedAboveVah = 0; _barsAcceptedBelowVal = 0; _barsWasAboveVah = 0; _barsWasBelowVal = 0;
                _barsSinceSessionHigh = 0; _barsSinceSessionLow = 0; _isMicroBalance = false;
                _structureTrend = 0; _consecBosCount = 0; _lastStructureTag = "NEUTRAL";
            }

            if (High[0] >= _sessionHigh) { _sessionHigh = High[0]; _barsSinceSessionHigh = 0; } else _barsSinceSessionHigh++;
            if (Low[0]  <= _sessionLow)  { _sessionLow  = Low[0];  _barsSinceSessionLow  = 0; } else _barsSinceSessionLow++;

            // 2. VWAP, Velocity & Volume
            double typicalPrice = (High[0] + Low[0] + Close[0]) / 3.0;
            double barTotalVol  = Math.Max(1.0, volType.Volumes[CurrentBar].TotalVolume);
            _vwapSumPV  += typicalPrice * barTotalVol; _vwapSumV += barTotalVol; _vwapSumP2V += (typicalPrice * typicalPrice) * barTotalVol;
            _vwapVal     = _vwapSumPV / _vwapSumV;
            _vwapStd1    = Math.Sqrt(Math.Max(0.0, (_vwapSumP2V / _vwapSumV) - (_vwapVal * _vwapVal)));

            _recentBarVols.Enqueue(barTotalVol);
            if (_recentBarVols.Count > 20) _recentBarVols.Dequeue();

            if (CurrentBar >= 1)
            {
                double barSec = Math.Max(1.0, Math.Min(600.0, (Time[0] - Time[1]).TotalSeconds));
                _recentBarSecs.Enqueue(barSec);
                if (_recentBarSecs.Count > 10) _recentBarSecs.Dequeue();
                _sessionSecSum += barSec; _sessionBarCount++;
            }

            // 3. Session CVD & Freight Train
            long barDelta  = volType.Volumes[CurrentBar].BarDelta;
            double prevCvd = (isSessionStart || CurrentBar == 0) ? 0.0 : _cvdClose[1];
            _cvdClose[0]   = prevCvd + barDelta;
            UpdateCvdFreightTrain();

            // 4. Volumetric Scan
            int tpoBucket = (int)(Time[0].TimeOfDay.TotalMinutes / 30);
            long lowKey = ToTickKey(Low[0]), highKey = ToTickKey(High[0]);
            DateTime nyTime = TimeZoneInfo.ConvertTime(DateTime.SpecifyKind(Time[0], DateTimeKind.Unspecified),
                NinjaTrader.Core.Globals.GeneralOptions.TimeZoneInfo, _newYorkZone);
            var profileVolume = SelectComparisonProfile(nyTime);
            long[] barAsk = new long[checked((int)(highKey - lowKey + 1))];
            long[] barBid = new long[barAsk.Length];
            double tradedPriceVolume = 0, tradedVolume = 0;
            double barRange = Math.Max(TickSize, High[0] - Low[0]);
            double lowZoneCeil = Low[0] + barRange * 0.35, highZoneFloor = High[0] - barRange * 0.35;

            double barPocPrice = Low[0], maxLowerPx = Low[0], maxUpperPx = High[0];
            long barMaxVol = 0, lowerClusterVol = 0, upperClusterVol = 0, maxLowerLvlVol = 0, maxUpperLvlVol = 0;
            UpdateStackedImbalanceZones();

            for (long k = lowKey; k <= highKey; k++)
            {
                double p  = FromTickKey(k);
                long tVol = volType.Volumes[CurrentBar].GetTotalVolumeForPrice(p);
                long aVol = volType.Volumes[CurrentBar].GetAskVolumeForPrice(p);
                long bVol = volType.Volumes[CurrentBar].GetBidVolumeForPrice(p);
                int level = (int)(k - lowKey);
                barAsk[level] = aVol;
                barBid[level] = bVol;
                tradedPriceVolume += p * tVol;
                tradedVolume += tVol;
                if (profileVolume != null && tVol > 0)
                    profileVolume[k] = (profileVolume.TryGetValue(k, out long prior) ? prior : 0) + tVol;

                if (tVol > barMaxVol) { barMaxVol = tVol; barPocPrice = p; }
                if (p <= lowZoneCeil)   { lowerClusterVol += tVol; if (tVol > maxLowerLvlVol) { maxLowerLvlVol = tVol; maxLowerPx = p; } }
                if (p >= highZoneFloor) { upperClusterVol += tVol; if (tVol > maxUpperLvlVol) { maxUpperLvlVol = tVol; maxUpperPx = p; } }

                long prevV; _volProfile.TryGetValue(k, out prevV); _volProfile[k] = prevV + tVol;
                long prevD; _deltaProfile.TryGetValue(k, out prevD); _deltaProfile[k] = prevD + (aVol - bVol);

                HashSet<int> periods;
                if (!_tpoProfile.TryGetValue(k, out periods)) { periods = new HashSet<int>(); _tpoProfile[k] = periods; }
                periods.Add(tpoBucket);
            }

            DetectStackedImbalances(lowKey, barAsk, barBid, out bool hasBullStack, out bool hasBearStack);

            long askAtHigh = volType.Volumes[CurrentBar].GetAskVolumeForPrice(High[0]);
            long bidAtLow  = volType.Volumes[CurrentBar].GetBidVolumeForPrice(Low[0]);

            UpdateInitialBalance();
            ComputeProfileAndTpo();
            if (EnableMultiTfProfiles)
            {
                long epochMs = new DateTimeOffset(DateTime.SpecifyKind(Time[0], DateTimeKind.Utc)).ToUnixTimeMilliseconds();
                UpdateMultiTfProfiles(nyTime, epochMs, lowKey, barAsk, barBid, isSessionStart);
            }
            if (State == State.Realtime || CurrentBar >= Bars.Count - 2)
            {
                var profile = BuildVolumeProfile(CurrentBar);
                lock (_visualLock) _currentVolumeProfile = profile;
            }
            UpdateVolatilityGexProxy();
            DetectEarlyInstitutionalAbsorption(barTotalVol, barDelta, lowerClusterVol, upperClusterVol, maxLowerPx, maxUpperPx);

            if (CurrentBar >= SwingStrength * 2 + 2) DetectSwingPivots();
            EvaluateOrderFlowStructure(barDelta, barTotalVol, barPocPrice, hasBullStack, hasBearStack, askAtHigh, bidAtLow);

            UpdatePersistentZonesAndReactions(barDelta, barRange, askAtHigh, bidAtLow);
            UpdateRetest50Zones();
            UpdateMicroBalanceDetector();
            PublishBarReview(barDelta, lowKey, barAsk, barBid, tradedVolume, tradedPriceVolume, hasBullStack, hasBearStack,
                volType.Volumes[CurrentBar].Trades, volType.Volumes[CurrentBar].TotalVolume, isSessionStart);
            SynthesizeAndPublishSnapshot(Close[0], Time[0]);
            EvaluateExperimentalBboReversal(_latestReview, _snapshot.Regime);
            EvaluateEntryReasons(_latestReview);
            EvaluateLiquidityAnalysis(_latestReview, _snapshot, lowKey, barAsk, barBid);
            EvaluateAgreementSignal(_latestReview, _snapshot);
            AdvanceAgreementWatch(_latestReview);
            CaptureDirectionStrip(_latestReview, _snapshot);
            PublishResolvedAgreement(_latestReview);
            RestoreOrArchiveAgreement(_latestReview);
            if (SaveReviewJournal)
            {
                AppendCompactResearch(_latestReview, _snapshot);
                UpdateCandidateJournal(_latestReview);
                if (_wireAuditQueue != null)
                {
                    if (ShowHud && Connection.PlaybackConnection != null)
                    {
                        var snapshot = _snapshot;
                        GetHudAdvisory(snapshot, out string advisory, out string room);
                        RecordHudAdvisory(snapshot, advisory, room);
                    }
                    QueueWire(new WireAuditRow
                    {
                        Kind = "BarClose", MarketTime = Time[0], Bar = CurrentBar, Price = Close[0],
                        Volume = volType.Volumes[CurrentBar].TotalVolume,
                        Bid = _latestReview?.BestBid ?? 0, Ask = _latestReview?.BestAsk ?? 0,
                        Text = _latestReview?.EffortLabel, Detail = _latestReview?.Events
                    });
                    for (int level = 0; FullRawMarketJournal && level < barAsk.Length && level < barBid.Length; level++)
                    {
                        if (barAsk[level] == 0 && barBid[level] == 0) continue;
                        QueueWire(new WireAuditRow
                        {
                            Kind = "Footprint", MarketTime = Time[0], Bar = CurrentBar,
                            Price = FromTickKey(lowKey + level), BidContracts = barBid[level], AskContracts = barAsk[level],
                            Volume = barBid[level] + barAsk[level]
                        });
                    }
                }
            }
        }

        private void UpdatePersistentZonesAndReactions(long barDelta, double barRange, long askAtHigh, long bidAtLow)
        {
            var rxnMarkers = new List<ChartMarker>();
            bool bullOfNow = (_earlyAbsDir == 1 || _lastStructureEvent == 3);
            bool bearOfNow = (_earlyAbsDir == -1 || _lastStructureEvent == -3);

            lock (_visualLock)
            {
                for (int i = 0; i < _saturationZones.Count; i++)
                {
                    PersistentZone z = _saturationZones[i];
                    z.EndBarIdx = CurrentBar;
                    if (CurrentBar > z.StartBarIdx)
                        UpdateZoneTest(CurrentBar, Low[0], High[0], Close[0], z.BottomPrice, z.TopPrice, z.IsBull,
                            ref z.FirstTouchBar, ref z.HoldBar);

                    if (CurrentBar - z.StartBarIdx >= 2)
                    {
                        bool mitigated = z.IsBull ? (Close[0] < z.BottomPrice - TickSize * 2) : (Close[0] > z.TopPrice + TickSize * 2);
                        if (mitigated)
                        {
                            z.IsFilled = true;
                            _closedSaturationZones.Add(z);
                            _saturationZones.RemoveAt(i--);
                            continue;
                        }

                        if (EnableZoneReactions && (CurrentBar - z.LastReactionBarIdx) >= 3)
                        {
                            double zoneMid = (z.TopPrice + z.BottomPrice) * 0.5;
                            if (!z.IsBull)
                            {
                                bool tapped = High[0] >= z.BottomPrice - TickSize * 2 && Close[0] <= z.TopPrice + TickSize;
                                bool reject = Close[0] < Open[0] || Close[0] <= Low[0] + barRange * 0.45 || Close[0] < z.BottomPrice;
                                bool ofOk   = barDelta <= 10 || askAtHigh <= 8 || bearOfNow || Close[0] < zoneMid;
                                if (tapped && reject && ofOk)
                                {
                                    z.TestCount++; z.LastReactionBarIdx = CurrentBar;
                                    bool isStar = (z.TestCount == 1 && (barDelta < 0 || askAtHigh <= 8 || bearOfNow)) || bearOfNow || z.IsIceberg;
                                    rxnMarkers.Add(new ChartMarker { BarIdx = CurrentBar, Price = High[0], IsBull = false, IsStar = isStar, Kind = MarkerKind.ZoneReaction, CustomTag = isStar ? "★ RXN ▼" : "RXN ▼" });
                                    _zoneReactionSeries[0] = isStar ? -2 : -1;
                                    _lastZoneRxnDir = -1; _lastZoneRxnPx = Close[0]; _lastZoneRxnStar = isStar; _zoneRxnDecayBars = 4;
                                    _activeSetupBanner = $"{(isStar ? "★ A+ " : "")}SHORT ZONE RXN ({z.BaseLabel} T{z.TestCount}) @ {Close[0]:0.00}";
                                    _setupBannerDecayBars = 5;
                                }
                            }
                            else
                            {
                                bool tapped = Low[0] <= z.TopPrice + TickSize * 2 && Close[0] >= z.BottomPrice - TickSize;
                                bool reject = Close[0] > Open[0] || Close[0] >= High[0] - barRange * 0.45 || Close[0] > z.TopPrice;
                                bool ofOk   = barDelta >= -10 || bidAtLow <= 8 || bullOfNow || Close[0] > zoneMid;
                                if (tapped && reject && ofOk)
                                {
                                    z.TestCount++; z.LastReactionBarIdx = CurrentBar;
                                    bool isStar = (z.TestCount == 1 && (barDelta > 0 || bidAtLow <= 8 || bullOfNow)) || bullOfNow || z.IsIceberg;
                                    rxnMarkers.Add(new ChartMarker { BarIdx = CurrentBar, Price = Low[0], IsBull = true, IsStar = isStar, Kind = MarkerKind.ZoneReaction, CustomTag = isStar ? "★ RXN ▲" : "RXN ▲" });
                                    _zoneReactionSeries[0] = isStar ? 2 : 1;
                                    _lastZoneRxnDir = 1; _lastZoneRxnPx = Close[0]; _lastZoneRxnStar = isStar; _zoneRxnDecayBars = 4;
                                    _activeSetupBanner = $"{(isStar ? "★ A+ " : "")}LONG ZONE RXN ({z.BaseLabel} T{z.TestCount}) @ {Close[0]:0.00}";
                                    _setupBannerDecayBars = 5;
                                }
                            }
                        }
                    }
                }

                for (int i = 0; i < _pocHistory.Count; i++)
                {
                    HistoricalPocLine p = _pocHistory[i];
                    if (p.IsFilled) continue;
                    p.EndBarIdx = CurrentBar;
                    if (Low[0] <= p.Price && High[0] >= p.Price) { p.IsFilled = true; p.IsVirgin = false; p.EndBarIdx = CurrentBar; }
                }
            }

            for (int i = 0; i < rxnMarkers.Count; i++)
                AddChartMarker(rxnMarkers[i].BarIdx, rxnMarkers[i].Price, rxnMarkers[i].IsBull, rxnMarkers[i].Kind, rxnMarkers[i].CustomTag, rxnMarkers[i].IsStar);
        }

        private void UpdateStackedImbalanceZones()
        {
            lock (_visualLock)
            {
                for (int i = _activeImbalanceZones.Count - 1; i >= 0; i--)
                {
                    var zone = _activeImbalanceZones[i];
                    if (!zone.Update(CurrentBar, Low[0], High[0], Close[0])) continue;
                    _closedImbalanceZones.Add(zone);
                    _activeImbalanceZones.RemoveAt(i);
                }
            }
        }

        private static void UpdateZoneTest(int bar, double low, double high, double close, double bottom,
            double top, bool isBull, ref int firstTouch, ref int hold)
        {
            bool overlaps = low <= top && high >= bottom;
            if (overlaps && firstTouch < 0) firstTouch = bar;
            if (hold < 0 && firstTouch >= 0 && (isBull ? close > top : close < bottom))
                hold = bar;
        }

        private SessionVolumeProfile BuildVolumeProfile(int endBar)
        {
            return new SessionVolumeProfile
            {
                StartBar = _sessionStartBarIdx, EndBar = endBar,
                Poc = _sessionPoc, Vah = _sessionVah, Val = _sessionVal,
                Volume = _volProfile.ToArray(), Delta = new Dictionary<long, long>(_deltaProfile)
            };
        }

        private void DetectStackedImbalances(long lowTick, long[] ask, long[] bid, out bool hasBullStack, out bool hasBearStack)
        {
            int bullRun = 0, bearRun = 0;
            hasBullStack = false;
            hasBearStack = false;
            // The extra iteration closes any run that reaches the last price level.
            for (int level = 0; level <= ask.Length; level++)
            {
                bool bull = level > 0 && level < ask.Length && MeetsStackedImbalance(ask[level], bid[level - 1]);
                bool bear = level < bid.Length - 1 && MeetsStackedImbalance(bid[level], ask[level + 1]);
                if (!bull && bullRun >= StackedImbalanceMinLevels)
                {
                    AddStackedImbalanceZone(lowTick + level - bullRun, lowTick + level - 1, true);
                    hasBullStack = true;
                }
                if (!bear && bearRun >= StackedImbalanceMinLevels)
                {
                    AddStackedImbalanceZone(lowTick + level - bearRun, lowTick + level - 1, false);
                    hasBearStack = true;
                }
                bullRun = bull ? bullRun + 1 : 0;
                bearRun = bear ? bearRun + 1 : 0;
            }
        }

        private bool MeetsStackedImbalance(long dominant, long opposing)
        {
            return dominant >= StackedImbalanceMinVolume
                && dominant - opposing >= StackedImbalanceMinDifference
                && (opposing > 0 || !StackedImbalanceIgnoreZero)
                && dominant >= Math.Max(1L, opposing) * StackedImbalanceRatio;
        }

        private void AddStackedImbalanceZone(long lowTick, long highTick, bool isBull)
        {
            double bottom = FromTickKey(lowTick), top = FromTickKey(highTick);
            lock (_visualLock)
            {
                if (_activeImbalanceZones.Any(z => z.IsBull == isBull && z.BottomPrice == bottom && z.TopPrice == top))
                    return;

                _activeImbalanceZones.Add(new StackedImbalanceZone
                {
                    StartBarIdx = CurrentBar, BottomPrice = bottom, TopPrice = top, IsBull = isBull
                });
            }
        }

        private Dictionary<long, long> SelectComparisonProfile(DateTime nyTime)
        {
            TimeSpan clock = nyTime.TimeOfDay;
            DateTime sessionDate = clock >= TimeSpan.FromHours(18) ? nyTime.Date.AddDays(1) : nyTime.Date;
            if (sessionDate != _profileDate)
            {
                _profileDate = sessionDate;
                _overnightVolume.Clear();
                _newYorkVolume.Clear();
                _nyAnchorBar = -1;
            }
            if (clock >= TimeSpan.FromHours(18) || clock < TimeSpan.FromHours(9.5)) return _overnightVolume;
            if (clock >= TimeSpan.FromHours(16)) return null;
            if (_nyAnchorBar < 0) _nyAnchorBar = CurrentBar;
            return _newYorkVolume;
        }

        private string CompareValueAreas()
        {
            if (!TryProfileValue(_overnightVolume, out long overnightLow, out long overnightHigh)
                || !TryProfileValue(_newYorkVolume, out long rthLow, out long rthHigh)) return null;

            string relation = rthLow > overnightHigh ? "RTH value above ON"
                : rthHigh < overnightLow ? "RTH value below ON"
                : rthLow >= overnightLow && rthHigh <= overnightHigh ? "RTH value inside ON"
                : rthLow <= overnightLow && rthHigh >= overnightHigh ? "RTH value spans ON" : "RTH / ON values overlap";
            return $"{relation} · ON {_overnightVolume.Values.Sum():N0} / RTH {_newYorkVolume.Values.Sum():N0} cts";
        }

        private bool TryProfileValue(Dictionary<long, long> profile, out long low, out long high)
        {
            low = high = 0;
            if (profile.Count == 0) return false;

            var prices = profile.OrderBy(p => p.Key).ToArray();
            int poc = 0;
            long total = 0;
            for (int i = 0; i < prices.Length; i++)
            {
                total += prices[i].Value;
                if (prices[i].Value > prices[poc].Value) poc = i;
            }

            int left = poc, right = poc;
            long included = prices[poc].Value;
            double target = total * ValueAreaPercent / 100.0;
            while (included < target && (left > 0 || right < prices.Length - 1))
            {
                long lower = left > 0 ? prices[left - 1].Value : -1;
                long upper = right < prices.Length - 1 ? prices[right + 1].Value : -1;
                included += upper >= lower ? prices[++right].Value : prices[--left].Value;
            }
            low = prices[left].Key; high = prices[right].Key;
            return true;
        }

        private void RecordReviewDepth(MarketDepthEventArgs e, List<DomRow> ladder)
        {
            if (State != State.Realtime || e.Time == DateTime.MinValue) return;
            bool existing = e.Position < ladder.Count && ladder[e.Position].Price > 0;
            bool samePrice = existing && ladder[e.Position].Price == e.Price;
            bool comparable = e.Operation == Operation.Update && samePrice;
            if (e.Price <= 0 && !existing) return;
            long quantity = comparable ? e.Volume - ladder[e.Position].Volume : 0;
            if (comparable && quantity == 0) return;

            // Positional Add/Remove or replacement may change the coverage. Do not count them as cancels.
            if (_reviewDepthEvents.Count >= 12000)
            {
                var dropped = _reviewDepthEvents.Dequeue();
                if (dropped.Time > _reviewDepthOverflow) _reviewDepthOverflow = dropped.Time;
            }
            _reviewDepthEvents.Enqueue(new DepthMove
            {
                Time = e.Time, PriceTick = ToTickKey(e.Operation == Operation.Remove && existing ? ladder[e.Position].Price : e.Price),
                Quantity = quantity, IsBid = e.MarketDataType == MarketDataType.Bid, CoverageChange = !comparable
            });
        }

        private void CaptureReviewDepth(BarReview review, DateTime previousBarTime, int levelCount)
        {
            if (State != State.Realtime) return;
            var depth = new Dictionary<long, DepthSummary>();
            lock (_bookLock)
            {
                while (_reviewDepthEvents.Count > 0 && _reviewDepthEvents.Peek().Time <= review.Time)
                {
                    var change = _reviewDepthEvents.Dequeue();
                    if (change.Time < previousBarTime) continue;
                    if (change.PriceTick < review.LowTick - 12 || change.PriceTick >= review.LowTick + levelCount + 12)
                        continue;
                    if (!depth.TryGetValue(change.PriceTick, out var totals))
                        depth[change.PriceTick] = totals = new DepthSummary();

                    if (change.CoverageChange) totals.CoverageChanges++;
                    else if (change.IsBid && change.Quantity > 0) totals.BidAdded += change.Quantity;
                    else if (change.IsBid) totals.BidReduced -= change.Quantity;
                    else if (change.Quantity > 0) totals.AskAdded += change.Quantity;
                    else totals.AskReduced -= change.Quantity;
                }

                if (_reviewDepthOverflow >= previousBarTime || _lastBidDepthTime > review.Time || _lastAskDepthTime > review.Time
                    || !ContextBrainSnapshot.IsDepthRecent(review.Time, _lastBidDepthTime, _lastAskDepthTime)
                    || _liveBids.Count == 0 || _liveAsks.Count == 0)
                    return;
                review.BestBid = _liveBids[0].Price;
                review.BestAsk = _liveAsks[0].Price;
                review.DepthValid = review.BestBid > 0 && review.BestAsk > review.BestBid;
            }
            if (review.DepthValid) review.Depth = depth;
        }

        private static int ReadLevelSignal(bool bullZone, double close, double lower, double upper,
            long buys, long sells, double tickSize)
        {
            if (close >= upper + tickSize && buys >= 20 && buys >= sells * 1.5)
                return bullZone ? 1 : 2;
            if (close <= lower - tickSize && sells >= 20 && sells >= buys * 1.5)
                return bullZone ? -2 : -1;
            return 0;
        }

        private void PublishBarReview(long delta, long lowTick, long[] ask, long[] bid, double volume, double priceVolume, bool bullStack, bool bearStack, long trades, long totalVolume, bool sessionStart)
        {
            var review = new BarReview
            {
                Bar = CurrentBar, SessionStart = _sessionStartBarIdx, Time = Time[0], Delta = delta, Open = Open[0], Low = Low[0], High = High[0], Close = Close[0],
                BarVolume = totalVolume, BarTrades = trades, CumulativeDelta = _cvdClose[0],
                SessionIbHigh = _ibHigh, SessionIbLow = _ibLow,
                LowTick = lowTick, Poc = _sessionPoc, SessionVah = _sessionVah, SessionVal = _sessionVal,
                SessionVwap = _vwapVal, SessionVwapDeviation = _vwapStd1,
                VolumeBefore = _reviewCumVolume, PriceVolumeBefore = _reviewCumPV,
                AccVolume = _reviewCumVolume + volume, AccPriceVolume = _reviewCumPV + priceVolume
            };
            _reviewCumVolume = review.AccVolume;
            _reviewCumPV = review.AccPriceVolume;
            if (Math.Abs(_lastStructureEvent) == 2) _chochAnchorBar = CurrentBar;
            if (State == State.Realtime || CurrentBar >= Bars.Count - 2)
                review.Auction = CompareValueAreas();

            BarReview previous = _latestReview;
            if (ShowSessionPhaseMarkers)
            {
                review.SessionPhase = ReadSessionContext(review.Time).Phase;
                if (previous?.SessionPhase != null && review.SessionPhase != previous.SessionPhase)
                    review.SessionPhaseStart = review.SessionPhase;
            }
            if (EnableTapeSpeed)
            {
                review.Tape = ReadTapeSpeed(previous?.Tape, trades, totalVolume, delta, sessionStart);
                ScoreTapeResearch(review.Tape, previous?.Tape, review.SessionPhase ?? ReadSessionContext(review.Time).Phase, sessionStart);
            }
            AnalyzeAtasStudies(review, ask, bid);
            EvaluateDeepEfforts(review, previous, ask, bid, bullStack, bearStack);
            CaptureReviewDepth(review, previous?.Time ?? review.Time, ask.Length);
            if (previous != null && previous.DepthValid && review.DepthValid)
            {
                review.PriorBid = previous.BestBid;
                review.PriorAsk = previous.BestAsk;
            }

            bool bullZone = false;
            double lower = 0, upper = 0, best = double.MaxValue;
            lock (_visualLock)
            {
                foreach (var z in _saturationZones)
                    Consider(z.StartBarIdx, z.BottomPrice, z.TopPrice, z.IsBull, z.BaseLabel);
                foreach (var z in _activeImbalanceZones)
                    Consider(z.StartBarIdx, z.BottomPrice, z.TopPrice, z.IsBull, "STACK");
                for (int i = _closedSaturationZones.Count - 1; i >= 0 && _closedSaturationZones[i].EndBarIdx == CurrentBar; i--)
                {
                    var z = _closedSaturationZones[i];
                    Consider(z.StartBarIdx, z.BottomPrice, z.TopPrice, z.IsBull, z.BaseLabel);
                }
                for (int i = _closedImbalanceZones.Count - 1; i >= 0 && _closedImbalanceZones[i].EndBarIdx == CurrentBar; i--)
                {
                    var z = _closedImbalanceZones[i];
                    Consider(z.StartBarIdx, z.BottomPrice, z.TopPrice, z.IsBull, "STACK");
                }
            }

            foreach (var zone in _effortZones)
                if (zone.EndBar < 0 || zone.EndBar == CurrentBar)
                    Consider(zone.StartBar, zone.Bottom, zone.Top, zone.IsBullish, "EFFORT");

            var events = new List<string>(5);
            if (review.EffortLabel != null) events.Add("EFF " + review.EffortLabel);
            if (review.Tape?.Fast == true) events.Add($"TAPE {review.Tape.Response} x{review.Tape.Streak}");
            if (_lastStructureEvent != 0) events.Add(_lastStructureTag);
            if (_earlyAbsSeries[0] != 0) events.Add("ABS");
            if (_retest50SignalSeries[0] != 0) events.Add("50% RETEST");
            if (_zoneReactionSeries[0] != 0) events.Add("RXN");
            if (_stopRunSeries[0] != 0) events.Add("EXEC BURST");
            if (review.HeavyBid > 0) events.Add($"HEAVY BID {review.HeavyBid:N0}");
            if (review.HeavyAsk > 0) events.Add($"HEAVY ASK {review.HeavyAsk:N0}");
            if (review.HvnTouched) events.Add("HVN FIRST RETEST");
            review.Events = string.Join("  ›  ", events);

            if (review.Zone != null)
            {
                review.Level = bullZone ? upper : lower;
                long first = Math.Max(lowTick, ToTickKey(lower) - 2), last = Math.Min(lowTick + ask.Length - 1, ToTickKey(upper) + 2);
                for (long price = first; price <= last; price++)
                {
                    review.BuyAtLevel += ask[(int)(price - lowTick)];
                    review.SellAtLevel += bid[(int)(price - lowTick)];
                }
                review.MoveTicks = (review.Close - review.Level) / TickSize;
                int rawSignal = ReadLevelSignal(bullZone, review.Close, lower, upper, review.BuyAtLevel, review.SellAtLevel, TickSize);
                bool upBreak = !bullZone && review.Close > upper, downBreak = bullZone && review.Close < lower;
                review.RawSignal = rawSignal;
                bool quotesFollow = review.DepthValid && (upBreak ? review.PriorBid > 0 && review.BestBid >= upper && review.BestBid > review.PriorBid
                    : downBreak && review.PriorAsk > 0 && review.BestAsk <= lower && review.BestAsk < review.PriorAsk);
                bool firstTest = (previous == null || previous.Zone != review.Zone || previous.Level != review.Level
                    || previous.RawSignal != rawSignal);
                if (rawSignal != 0 && firstTest) review.Signal = rawSignal;
                long reduced = 0;
                int unknown = 0;
                if (review.DepthValid)
                {
                    for (long level = ToTickKey(lower) - 2; level <= ToTickKey(upper) + 2; level++)
                    {
                        if (!review.Depth.TryGetValue(level, out var change)) continue;
                        reduced += upBreak ? change.AskReduced : change.BidReduced;
                        unknown += change.CoverageChanges;
                    }
                }
                if (upBreak || downBreak)
                    review.Read = Math.Abs(rawSignal) == 2 ? (quotesFollow ? "Break · prints + book follow" : "Break · directional prints")
                        : !review.DepthValid || unknown > 0 ? "Break · depth evidence incomplete"
                        : reduced >= 20 && reduced > 2 * (upBreak ? review.BuyAtLevel : review.SellAtLevel)
                            ? "Break · size fell, light prints" : "Break · light prints";
                else if (rawSignal != 0) review.Read = "Zone hold · price response";
                else if ((bullZone ? review.SellAtLevel : review.BuyAtLevel) >= 20 && Math.Abs(review.MoveTicks) <= 3)
                    review.Read = "Effort high · progress limited";
                else review.Read = "Zone test · response forming";
            }

            _analyticalSignal[0] = review.Signal;
            TrackFollowThrough(review, lower, upper, bullZone);
            if (CurrentBar >= _sessionStartBarIdx + 5)
            {
                double priorLow = Low[1], priorHigh = High[1];
                for (int i = 2; i <= 5; i++)
                {
                    priorLow = Math.Min(priorLow, Low[i]);
                    priorHigh = Math.Max(priorHigh, High[i]);
                }
                bool reclaimUp = review.Low < priorLow && review.Close > priorLow;
                bool reclaimDown = review.High > priorHigh && review.Close < priorHigh;
                if (reclaimUp != reclaimDown) review.ReclaimDirection = reclaimUp ? 1 : -1;
            }

            lock (_visualLock)
            {
                if (_reviews.TryGetValue(CurrentBar - 3, out var earlier) && earlier.ReclaimDirection != 0
                    && earlier.SessionStart == review.SessionStart)
                    earlier.ReclaimFollowThrough = earlier.ReclaimDirection * (review.Close - earlier.Close) / TickSize;
                _reviews[CurrentBar] = review;
                _reviews.Remove(CurrentBar - 2400);
                _latestReview = review;
                if (previous != null) previous.Depth = null;
            }

            void Consider(int start, double bottom, double top, bool bull, string label)
            {
                if (start >= CurrentBar || review.Low > top || review.High < bottom) return;
                double distance = Math.Abs(review.Close - (bull ? top : bottom));
                if (distance >= best) return;
                best = distance; lower = bottom; upper = top; bullZone = bull; review.Zone = label;
            }
        }

        [Display(Name = "Full Raw Market Journal", Order = 9, GroupName = "0. Chart Display")]
        public bool FullRawMarketJournal { get; set; }

        [Display(Name = "Research Playback Quote Updates", Order = 14, GroupName = "0. Chart Display")]
        public bool ResearchPlaybackQuoteUpdates { get; set; } = true;

        private bool CapturePlaybackQuotes => ResearchPlaybackQuoteUpdates && Connection.PlaybackConnection != null;

        private StreamWriter _compactResearchWriter;
        private bool _compactResearchFailed;
        private readonly Dictionary<string, Queue<double>> _phaseTapeRates = new Dictionary<string, Queue<double>>();

        private void ScoreTapeResearch(TapeBar tape, TapeBar prior, string phase, bool sessionStart)
        {
            if (sessionStart) _phaseTapeRates.Clear();
            if (tape == null || !tape.Seconds.HasValue || tape.Seconds <= 0) return;
            double? rate = TapeRateMetric == ContextBrainTapeMetric.Trades ? tape.TradesPerSecond
                : TapeRateMetric == ContextBrainTapeMetric.Volume ? tape.ContractsPerSecond
                : Math.Abs(tape.DeltaPerSecond ?? 0);
            if (!rate.HasValue || rate <= 0) return;
            if (!_phaseTapeRates.TryGetValue(phase, out var past))
                _phaseTapeRates[phase] = past = new Queue<double>();
            if (past.Count >= Math.Min(TapeBaselineBars, 15))
            {
                var sorted = past.ToArray();
                Array.Sort(sorted);
                double median = (sorted[(sorted.Length - 1) / 2] + sorted[sorted.Length / 2]) / 2;
                if (median > 0) tape.PhaseRatio = rate.Value / median;
            }
            past.Enqueue(rate.Value);
            while (past.Count > TapeBaselineBars) past.Dequeue();
            if (prior != null && prior.Session == tape.Session && prior.Bar == tape.Bar - 1)
            {
                if (prior.Ratio > 0 && tape.Ratio.HasValue) tape.Acceleration = tape.Ratio.Value / prior.Ratio.Value;
                if (prior.Fast && prior.Response == "Stall" && prior.Direction != 0)
                {
                    double midpoint = (High[1] + Low[1]) * 0.5;
                    if ((tape.Close - midpoint) * -prior.Direction >= TickSize)
                        tape.StallReclaimDirection = -prior.Direction;
                }
            }
            tape.TicksPerHundredContracts = 100 * Math.Abs(tape.BodyTicks) / Math.Max(1, tape.Volume);
        }

        private int PriorFastProgress(BarReview bar, int side)
        {
            int count = 0;
            lock (_visualLock)
            {
                for (int index = bar.Bar - 1; index >= bar.SessionStart; index--)
                {
                    if (!_reviews.TryGetValue(index, out var prior) || prior.Tape?.Fast != true
                        || prior.Tape.Response != "Progress" || prior.Tape.Direction != side) break;
                    count++;
                }
            }
            return count;
        }

        private void SaveAgreementResearchRules()
        {
            try
            {
                using (var writer = OpenCsv(_auditStem + "_agreement_rules.csv"))
                {
                    writer.WriteLine("Rank,Name,RequiredMaskHex,StopPoints,TargetPoints,RequiresL2");
                    for (int i = 0; i < AgreementRules.Length; i++)
                    {
                        var rule = AgreementRules[i];
                        WriteCsv(writer, i + 1, rule.Name, rule.Mask.ToString("X"), rule.Stop, rule.Target, (rule.Mask & 8UL) != 0);
                    }
                }
            }
            catch (Exception error) when (error is IOException || error is UnauthorizedAccessException)
            {
                Print("ContextBrain agreement rules journal: " + error.Message);
            }
        }

        private void AppendCompactResearch(BarReview bar, ContextBrainSnapshot snap)
        {
            if (bar == null || snap == null || _compactResearchFailed || State != State.Realtime || _auditStem == null) return;
            try
            {
                if (_compactResearchWriter == null)
                {
                    _compactResearchWriter = OpenCsv(_auditStem + "_research.csv");
                    SaveAgreementResearchRules();
                    _compactResearchWriter.WriteLine("Time,Bar,Open,High,Low,Close,Volume,Delta,Phase,Regime,Signal,Score,Zone,Read,Events,HeavyBid,HeavyAsk,BullSources,BearSources,BullPattern,BearPattern,BullDecision,BearDecision,BullScore,BearScore,StopNow,StopPrior,SweepNow,SweepPrior,TapeSeconds,TapeTradesPerSec,TapeContractsPerSec,TapeDeltaPerSec,TapeRatio,PhaseRatio,TapeAcceleration,TapeFast,TapeDirection,TapeResponse,TapeStreak,StallReclaimDirection,TicksPer100Contracts,BboStatus,BboMidTicks,BboImbalance,BboSource,DepthValid,NearBid,NearAsk,UpTarget,DownTarget,AgreementVotes,AgreementReference,AgreementStop,AgreementTarget,AgreementWinner,AgreementMatches,LongEntryReasons,LongEntryContext,ShortEntryReasons,ShortEntryContext,BidWallAnalysis,AskWallAnalysis,LiquidityBias,NextLevelAnalysis,AgreementLifecycle,AgreementKnownL2Wall,UpTargetWallSize,DownTargetWallSize,CaptureMode,L2Fresh,L1Bid,L1Ask,L1SpreadTicks,AllowedDirection,StructureTrend,StructureTag,CumulativeDelta,CvdChange3,Prior3High,Prior3Low,PriorFastUpBars,PriorFastDownBars,BullCvdPoints,BearCvdPoints,BullCvdSource,BearCvdSource,BullFeaturesHex,BearFeaturesHex,BullRuleMatches,BearRuleMatches,AgreementVotesBeforeDisplayFilter,AgreementDirectionBeforeDisplayFilter,AgreementWinnerBeforeDisplayFilter,AgreementMatchStopPoints,AgreementMatchTargetPoints,DeferredOrigin,DeferredSide,DeferredVotes,NextAbove,NextAboveSource,NextBelow,NextBelowSource,NextPreferred,Active50Direction,Active50Price,Active50Tapped,SessionVWAP,SessionPOC,SessionVAH,SessionVAL");
                }
                string stopNow, stopPrior, sweepNow, sweepPrior;
                lock (_visualLock)
                {
                    stopNow = Recent(MarkerKind.StopRun, bar.Bar);
                    stopPrior = Recent(MarkerKind.StopRun, bar.Bar - 1);
                    sweepNow = Recent(MarkerKind.Sweep, bar.Bar);
                    sweepPrior = Recent(MarkerKind.Sweep, bar.Bar - 1);
                }
                var tape = bar.Tape;
                ulong bullFeatures = ReadAgreementFeatures(bar, snap, 1, bar.BullAudit, out _);
                ulong bearFeatures = ReadAgreementFeatures(bar, snap, -1, bar.BearAudit, out _);
                int upRun = PriorFastProgress(bar, 1), downRun = PriorFastProgress(bar, -1);
                bool warm = bar.Bar - bar.SessionStart >= 3;
                bool hasQuote = bar.BestBid > 0 && bar.BestAsk >= bar.BestBid;
                var proposal = bar.AgreementProposal;
                WriteCsv(_compactResearchWriter, bar.Time.ToString("O"), bar.Bar, bar.Open, bar.High, bar.Low, bar.Close,
                    bar.BarVolume, bar.Delta, bar.SessionPhase ?? ReadSessionContext(bar.Time).Phase, snap.Regime, bar.EffortLabel,
                    bar.EffortScore, bar.Zone, bar.Read, bar.Events, bar.HeavyBid, bar.HeavyAsk, bar.BullAudit?.Sources,
                    bar.BearAudit?.Sources, bar.BullAudit?.Pattern, bar.BearAudit?.Pattern, bar.BullAudit?.Decision, bar.BearAudit?.Decision, bar.BullAudit?.Score, bar.BearAudit?.Score, stopNow, stopPrior, sweepNow,
                    sweepPrior, tape?.Seconds, tape?.TradesPerSecond, tape?.ContractsPerSecond, tape?.DeltaPerSecond,
                    tape?.Ratio, tape?.PhaseRatio, tape?.Acceleration, tape?.Fast, tape?.Direction, tape?.Response, tape?.Streak,
                    tape?.StallReclaimDirection, tape?.TicksPerHundredContracts, bar.ExperimentalBboStatus,
                    bar.ExperimentalBboStatus == "Confirmed" || bar.ExperimentalBboStatus == "Unconfirmed" ? (double?)bar.ExperimentalBboMidTicks : null,
                    bar.ExperimentalBboStatus == "Confirmed" || bar.ExperimentalBboStatus == "Unconfirmed" ? (double?)bar.ExperimentalBboImbalance : null,
                    bar.ExperimentalBboSource, snap.HasLiveL2, snap.NearBidContracts, snap.NearAskContracts,
                    snap.RealisticUpTarget, snap.RealisticDownTarget, bar.AgreementVotes, bar.AgreementEntry,
                    bar.AgreementStop, bar.AgreementTarget, bar.AgreementWinner, bar.AgreementMatches, bar.LongEntryReasons, bar.LongEntryContext,
                    bar.ShortEntryReasons, bar.ShortEntryContext, bar.BidWallAnalysis, bar.AskWallAnalysis, bar.LiquidityBias, bar.NextLevelAnalysis, bar.AgreementLifecycle, bar.AgreementKnownL2Wall,
                    snap.RealisticUpTargetSize, snap.RealisticDownTargetSize,
                    Connection.PlaybackConnection == null ? "Live" : UseDatabentoReplay ? "Playback with external depth configured" : "Playback",
                    snap.HasLiveL2 && snap.IsDepthRecent(bar.Time), bar.BestBid, bar.BestAsk,
                    hasQuote ? (double?)((bar.BestAsk - bar.BestBid) / TickSize) : null,
                    snap.AllowedDirection, snap.StructureTrend, snap.LastStructureTag, bar.CumulativeDelta,
                    warm ? (double?)(bar.CumulativeDelta - _cvdClose[3]) : null,
                    warm ? (double?)Math.Max(High[1], Math.Max(High[2], High[3])) : null,
                    warm ? (double?)Math.Min(Low[1], Math.Min(Low[2], Low[3])) : null,
                    upRun, downRun, bar.BullAudit?.CvdPoints, bar.BearAudit?.CvdPoints, bar.BullAudit?.CvdSource, bar.BearAudit?.CvdSource,
                    bullFeatures.ToString("X"), bearFeatures.ToString("X"),
                    AgreementRules.Count(rule => (bullFeatures & rule.Mask) == rule.Mask),
                    AgreementRules.Count(rule => (bearFeatures & rule.Mask) == rule.Mask),
                    proposal?.Votes ?? 0, proposal?.Direction ?? 0, proposal?.Rule,
                    proposal?.MatchedStopPoints, proposal?.MatchedTargetPoints,
                    resolvedAgreement?.OriginTime.ToString("O"), resolvedAgreement?.Direction, resolvedAgreement?.Votes,
                    bar.NextAbove, bar.NextAboveSource, bar.NextBelow, bar.NextBelowSource, bar.NextPreferred,
                    snap.ActiveRetestDir, snap.ActiveRetestMidPx, snap.ActiveRetestTapped,
                    snap.VwapValue, snap.SessionPoc, snap.SessionVah, snap.SessionVal);
                _compactResearchWriter.Flush();

                string Recent(MarkerKind kind, int index)
                {
                    bool bull = false, bear = false;
                    for (int i = _chartMarkers.Count - 1; i >= Math.Max(0, _chartMarkers.Count - 128); i--)
                    {
                        var marker = _chartMarkers[i];
                        if (marker.BarIdx != index || marker.Kind != kind) continue;
                        if (marker.IsBull) bull = true;
                        else bear = true;
                    }
                    return bull && bear ? "Both" : bull ? "Bull" : bear ? "Bear" : "";
                }
            }
            catch (Exception ex) when (ex is IOException || ex is UnauthorizedAccessException)
            {
                _compactResearchFailed = true;
                Print("ContextBrain compact journal: " + ex.Message);
            }
        }


        private TapeBar ReadTapeSpeed(TapeBar prior, long trades, long volume, long delta, bool sessionStart)
        {
            if (sessionStart) _tapeRates.Clear();
            var tape = new TapeBar
            {
                Bar = CurrentBar, Session = _sessionStartBarIdx, Time = Time[0], Close = Close[0],
                Trades = trades, Volume = volume, Delta = delta,
                DeltaPct = volume > 0 ? 100.0 * delta / volume : 0,
                BodyTicks = (Close[0] - Open[0]) / TickSize,
                RangeTicks = (High[0] - Low[0]) / TickSize,
                Response = "Unmeasured"
            };
            if (sessionStart || CurrentBar < 1) return tape;

            double seconds = (Time[0] - Time[1]).TotalSeconds;
            tape.Seconds = seconds >= 0 ? (double?)seconds : null;
            if (!tape.Seconds.HasValue || seconds <= 0 || volume <= 0) return tape;
            tape.TradesPerSecond = trades > 0 ? (double?)(trades / seconds) : null;
            tape.ContractsPerSecond = volume / seconds;
            tape.DeltaPerSecond = delta / seconds;
            double? rate = TapeRateMetric == ContextBrainTapeMetric.Trades ? tape.TradesPerSecond
                : TapeRateMetric == ContextBrainTapeMetric.Volume ? tape.ContractsPerSecond : Math.Abs(delta / seconds);
            if (!rate.HasValue) return tape;
            tape.Response = "Warming up";
            if (_tapeRates.Count >= TapeBaselineBars)
            {
                double[] samples = _tapeRates.ToArray();
                Array.Sort(samples);
                int middle = samples.Length / 2;
                double baseline = (samples[(samples.Length - 1) / 2] + samples[middle]) / 2;
                tape.Ratio = baseline > 0 ? (double?)(rate.Value / baseline) : null;
                tape.Fast = tape.Ratio >= TapeFastMultiplier;
                tape.Response = tape.Fast ? "Mixed" : "Normal";
                if (tape.Fast)
                {
                    tape.Direction = delta != 0 && Math.Abs(tape.DeltaPct) >= TapeMinDeltaPct ? Math.Sign(delta) : 0;
                    double progress = tape.Direction * tape.BodyTicks;
                    if (tape.Direction != 0)
                    {
                        double closeLocation = (Close[0] - Low[0]) / Math.Max(TickSize, High[0] - Low[0]);
                        if (tape.Direction < 0) closeLocation = 1 - closeLocation;
                        tape.Response = progress >= 4 && closeLocation >= 0.7 ? "Progress"
                            : progress <= 2 && closeLocation <= 0.6 ? "Stall" : "Mixed";
                    }
                    tape.Streak = prior != null && prior.Fast && prior.Bar == CurrentBar - 1
                        && prior.Session == tape.Session && prior.Direction == tape.Direction
                        ? prior.Streak + 1 : 1;
                }
            }
            _tapeRates.Enqueue(rate.Value);
            if (_tapeRates.Count > TapeBaselineBars) _tapeRates.Dequeue();
            return tape;
        }

        private static string TapeAdvisory(TapeBar tape)
        {
            if (tape == null) return null;
            if (tape.StallReclaimDirection != 0)
                return tape.StallReclaimDirection > 0 ? "Tape · reclaim up after selling stall" : "Tape · reclaim down after buying stall";
            if (!tape.Fast) return null;
            string side = tape.Direction > 0 ? "Buy" : tape.Direction < 0 ? "Sell" : "Mixed";
            return $"Tape {side} {tape.Response.ToLowerInvariant()} · {tape.Ratio:0.0}x · run {tape.Streak}";
        }

        private void TrackFollowThrough(BarReview review, double zoneLow, double zoneHigh, bool bullZone)
        {
            const int horizon = 5;
            lock (_visualLock)
            {
                for (int age = 1; age <= horizon; age++)
                {
                    if (!_reviews.TryGetValue(CurrentBar - age, out var start) || start.FollowDirection == 0 || start.FollowResult != null)
                        continue;
                    if (start.SessionStart != review.SessionStart)
                    {
                        start.FollowResult = "Session ended";
                        continue;
                    }
                    bool bull = start.FollowDirection > 0;
                    double best = bull ? review.High - start.Close : start.Close - review.Low;
                    double worst = bull ? start.Close - review.Low : review.High - start.Close;
                    start.FavorableTicks = Math.Max(start.FavorableTicks, best / TickSize);
                    start.AdverseTicks = Math.Max(start.AdverseTicks, worst / TickSize);
                    bool broke = bull ? review.Close < start.FollowLow : review.Close > start.FollowHigh;
                    if (broke) start.FollowResult = "Broke through";
                    else if (age == horizon)
                        start.FollowResult = (bull ? review.Close > start.FollowHigh : review.Close < start.FollowLow)
                            ? "Held" : "Inside";
                }

                int retest = Math.Sign(_retest50SignalSeries[0]);
                bool firstHvn = review.HvnTouched && review.HvnPeak > 0 && CurrentBar > 0
                    && (Close[1] > review.HvnHigh || Close[1] < review.HvnLow);
                bool firstTest = _activeImbalanceZones.Any(z => z.FirstTouchBar == CurrentBar && z.IsBull == bullZone
                    && z.BottomPrice == zoneLow && z.TopPrice == zoneHigh);
                for (int i = _closedImbalanceZones.Count - 1; !firstTest && i >= 0; i--)
                {
                    var zone = _closedImbalanceZones[i];
                    if (zone.EndBarIdx != CurrentBar) break;
                    firstTest = zone.FirstTouchBar == CurrentBar && zone.IsBull == bullZone
                        && zone.BottomPrice == zoneLow && zone.TopPrice == zoneHigh;
                }
                if (retest != 0)
                {
                    var zone = _retest50Zones.LastOrDefault(z => z.IsTapped && z.EndBarIdx == CurrentBar && z.IsBull == (retest > 0));
                    if (zone != null) Set("50% first retest", retest, zone.ZoneBottom, zone.ZoneTop);
                }
                else if (firstHvn)
                    Set("HVN first retest", Close[1] > review.HvnHigh ? 1 : -1, review.HvnLow, review.HvnHigh);
                else if (firstTest)
                    Set("Stack first retest", bullZone ? 1 : -1, zoneLow, zoneHigh);
                else if (review.EffortScore != 0)
                    Set("Deep Efforts", Math.Sign(review.EffortScore), review.Low, review.High);
                else if (review.Signal != 0)
                    Set("Brain zone signal", Math.Sign(review.Signal), zoneLow, zoneHigh);
            }

            void Set(string kind, int direction, double low, double high)
            {
                review.FollowEvent = kind;
                review.FollowDirection = direction;
                review.FollowLow = low;
                review.FollowHigh = high;
            }
        }

        private void EvaluateDeepEfforts(BarReview review, BarReview previous, long[] ask, long[] bid, bool bullStack, bool bearStack)
        {
            if (_deepEfforts == null) return;
            var bull = DeepEffortsEngine.ContextZones.None;
            var bear = DeepEffortsEngine.ContextZones.None;
            lock (_visualLock)
            {
                foreach (var zone in _saturationZones)
                    Add(zone.StartBarIdx, zone.BottomPrice, zone.TopPrice, zone.IsBull, DeepEffortsEngine.ContextZones.Absorption);
                foreach (var zone in _activeImbalanceZones)
                    Add(zone.StartBarIdx, zone.BottomPrice, zone.TopPrice, zone.IsBull, DeepEffortsEngine.ContextZones.Imbalance);
                if (UseEffortRetest50)
                    foreach (var zone in _retest50Zones)
                        if (zone.IsTapped && !zone.IsInvalidated && zone.EndBarIdx == CurrentBar)
                            Add(zone.StartBarIdx, zone.ZoneBottom, zone.ZoneTop, zone.IsBull, DeepEffortsEngine.ContextZones.Retest50);

                if (UseEffortVwap && previous != null)
                {
                    if (previous.SessionStart == review.SessionStart)
                    {
                        AddLevel(previous.SessionVwap, DeepEffortsEngine.ContextZones.Vwap);
                        if (previous.SessionVwapDeviation >= TickSize)
                            for (int band = 1; band <= 3; band++)
                            {
                                AddLevel(previous.SessionVwap + band * previous.SessionVwapDeviation, DeepEffortsEngine.ContextZones.VwapBand);
                                AddLevel(previous.SessionVwap - band * previous.SessionVwapDeviation, DeepEffortsEngine.ContextZones.VwapBand);
                            }
                    }

                    int anchorBar = GetVwapAnchorBar();
                    if (anchorBar >= 0 && _reviews.TryGetValue(anchorBar, out var anchor)
                        && previous.AccVolume > anchor.VolumeBefore)
                        AddLevel((previous.AccPriceVolume - anchor.PriceVolumeBefore) /
                            (previous.AccVolume - anchor.VolumeBefore), DeepEffortsEngine.ContextZones.AnchoredVwap);
                }

                if (UseEffortProfile)
                {
                    if (previous != null && previous.SessionStart == review.SessionStart)
                        AddProfile(previous.Poc, previous.SessionVah, previous.SessionVal);
                    AddProfile(_priorPoc, _priorVah, _priorVal);
                }

                if (EnableMultiTfProfiles && UseMultiTfProfileScoring)
                    EvaluateMultiTfProfileScoring(review, previous, ref bull, ref bear);

                if (review.HvnPeak > 0 && CurrentBar > 0)
                {
                    if (Close[1] > review.HvnHigh && review.Close >= review.HvnHigh)
                        Add(CurrentBar - 1, review.HvnLow, review.HvnHigh, true, DeepEffortsEngine.ContextZones.Hvn);
                    if (Close[1] < review.HvnLow && review.Close <= review.HvnLow)
                        Add(CurrentBar - 1, review.HvnLow, review.HvnHigh, false, DeepEffortsEngine.ContextZones.Hvn);
                }
            }

            if (UseEffortDeltaProfile)
            {
                review.LowerProfileDelta = ReadPriorDelta(review.Low, out long lowerVolume);
                review.UpperProfileDelta = ReadPriorDelta(review.High, out long upperVolume);
                bool strongBuy = review.UpperProfileDelta >= Math.Max(30, upperVolume * 0.20) && review.Delta > 0;
                bool strongSell = -review.LowerProfileDelta >= Math.Max(30, lowerVolume * 0.20) && review.Delta < 0;
                if (strongBuy || strongSell)
                {
                    double progress = (review.Close - Open[0]) / TickSize * (strongBuy ? 1 : -1);
                    double wick = strongBuy ? review.High - review.Close : review.Close - review.Low;
                    string side = strongBuy ? "Buy" : "Sell";
                    if (progress >= 4 && wick <= 3 * TickSize) review.DeltaResponse = side + " delta · price progressed";
                    else if (progress <= 2 && wick >= 4 * TickSize) review.DeltaResponse = side + " delta · price stalled";
                }
                if (bull != DeepEffortsEngine.ContextZones.None && review.Close > Open[0]
                    && review.LowerProfileDelta >= Math.Max(30, lowerVolume * 0.20))
                    bull |= DeepEffortsEngine.ContextZones.DeltaProfile;
                if (bear != DeepEffortsEngine.ContextZones.None && review.Close < Open[0]
                    && -review.UpperProfileDelta >= Math.Max(30, upperVolume * 0.20))
                    bear |= DeepEffortsEngine.ContextZones.DeltaProfile;
            }

            if (UseEffortTapeSpeed && review.Tape?.Response == "Progress")
            {
                if (review.Tape.Direction > 0 && bull != DeepEffortsEngine.ContextZones.None)
                    bull |= DeepEffortsEngine.ContextZones.TapeProgress;
                if (review.Tape.Direction < 0 && bear != DeepEffortsEngine.ContextZones.None)
                    bear |= DeepEffortsEngine.ContextZones.TapeProgress;
            }

            _deepEfforts.EvaluateContextBar(CurrentBar, bull, bear,
                DeepEffortUseBrainStackDetection ? (bool?)bullStack : null,
                DeepEffortUseBrainStackDetection ? (bool?)bearStack : null);
            if (DeepEffortShowEma20 && _deepEfforts.Values[0].IsValidDataPointAt(CurrentBar))
                review.EffortEma = _deepEfforts.Values[0].GetValueAt(CurrentBar);
            if (DeepEffortShowCvdDots)
                review.EffortCvd = _deepEfforts.CvdSignal.GetValueAt(CurrentBar);
            _effortZones = _deepEfforts.GetEffortZoneSnapshot();
            review.EffortLabel = _deepEfforts.HostedSignalLabel;
            if (SaveReviewJournal || ShowExperimentalBboReversal || ShowAgreementSignal)
            {
                review.BullAudit = _deepEfforts.BullAudit;
                review.BearAudit = _deepEfforts.BearAudit;
                if (SaveReviewJournal && _deepEfforts.CvdAuditBar == CurrentBar)
                    lock (_visualLock)
                        _cvdJournal.AddRange(_deepEfforts.CvdAuditEvents);
            }
            if (review.EffortLabel != null)
            {
                review.EffortScore = _deepEfforts.ConfluenceScore.GetValueAt(CurrentBar);
                _lastEffortSignal = review;
                if (DeepEffortEnableAlerts && State == State.Realtime
                    && Math.Abs(_deepEfforts.MasterSignal.GetValueAt(CurrentBar)) >= 2)
                    Alert("BrainEffort_" + CurrentBar, Priority.High, review.EffortLabel,
                        NinjaTrader.Core.Globals.InstallDir + @"\sounds\Alert1.wav", 5, Brushes.Black, Brushes.White);
            }

            long ReadPriorDelta(double price, out long volume)
            {
                volume = 0;
                long delta = 0;
                long center = ToTickKey(price);
                for (long tick = center - 2; tick <= center + 2; tick++)
                {
                    _deltaProfile.TryGetValue(tick, out long atPrice);
                    _volProfile.TryGetValue(tick, out long traded);
                    long index = tick - review.LowTick;
                    if (index >= 0 && index < ask.Length)
                    {
                        atPrice -= ask[(int)index] - bid[(int)index];
                        traded -= ask[(int)index] + bid[(int)index];
                    }
                    delta += atPrice;
                    volume += Math.Max(0, traded);
                }
                return delta;
            }

            void AddProfile(double poc, double vah, double val)
            {
                AddLevel(poc, DeepEffortsEngine.ContextZones.ProfilePoc);
                AddLevel(vah, DeepEffortsEngine.ContextZones.ProfileVah);
                AddLevel(val, DeepEffortsEngine.ContextZones.ProfileVal);
            }

            void AddLevel(double level, DeepEffortsEngine.ContextZones source)
            {
                if (!(level > 0) || level < review.Low || level > review.High || previous == null) return;
                // Accept a same-side hold or a directional cross that closes beyond the level.
                if (review.Close >= level + TickSize && (previous.Close >= level || review.Close > Open[0]))
                    bull |= source;
                if (review.Close <= level - TickSize && (previous.Close <= level || review.Close < Open[0]))
                    bear |= source;
            }

            void Add(int start, double low, double high, bool isBull, DeepEffortsEngine.ContextZones source)
            {
                if (start >= CurrentBar || review.Low > high || review.High < low) return;
                if (isBull && review.Close >= low) bull |= source;
                if (!isBull && review.Close <= high) bear |= source;
            }
        }

        private void AnalyzeAtasStudies(BarReview review, long[] ask, long[] bid)
        {
            if (_atasAbsorptionStudy != null)
            {
                var hit = _atasAbsorptionStudy.AddBar(review.Bar, review.LowTick,
                    ToTickKey(Math.Min(Open[0], Close[0])), ToTickKey(Math.Max(Open[0], Close[0])), ask, bid);
                review.HeavyAsk = hit.UpperAsk;
                review.HeavyBid = hit.LowerBid;
                review.HeavyAskTick = hit.UpperTick;
                review.HeavyBidTick = hit.LowerTick;
            }

            if (_atasHvnStudy == null) return;
            lock (_visualLock)
            {
                _atasHvnStudy.AddBar(review.Bar, review.Time, review.LowTick, ask, bid);
                var node = _atasHvnStudy.Nearest(ToTickKey(review.Close));
                if (node == null) return;
                review.HvnLow = FromTickKey(node.Low);
                review.HvnHigh = FromTickKey(node.High);
                review.HvnPeak = node.Peak;
                review.HvnTouched = node.TouchBar == review.Bar;
            }
        }

        private void UpdateCandidateJournal(BarReview review)
        {
            if (review == null || review.Bar != CurrentBar) return;
            lock (_visualLock)
            {
                for (int age = 1; age <= 5; age++)
                {
                    if (!_reviews.TryGetValue(CurrentBar - age, out var origin) || origin.SessionStart != review.SessionStart) continue;
                    Measure(origin.BullAudit, origin.Close);
                    Measure(origin.BearAudit, origin.Close);
                }
                CaptureContextAudit(review);
                _fullBarJournal.Add(review);
                if (FullRawMarketJournal) CaptureAuditZones(review.Bar);
                if (review.Tape != null)
                {
                    for (int age = 1; age <= 5; age++)
                    {
                        if (!_reviews.TryGetValue(review.Bar - age, out var origin) || origin.Tape == null
                            || !origin.Tape.Fast || origin.SessionStart != review.SessionStart) continue;
                        var tape = origin.Tape;
                        tape.Observed++;
                        tape.MaxUpTicks = Math.Max(tape.MaxUpTicks, (review.High - tape.Close) / TickSize);
                        tape.MaxDownTicks = Math.Max(tape.MaxDownTicks, (tape.Close - review.Low) / TickSize);
                        if (tape.Direction == 0) continue;
                        double favorable = (tape.Direction > 0 ? review.High - tape.Close : tape.Close - review.Low) / TickSize;
                        double adverse = (tape.Direction > 0 ? tape.Close - review.Low : review.High - tape.Close) / TickSize;
                        tape.Favorable = Math.Max(tape.Favorable, favorable);
                        tape.Adverse = Math.Max(tape.Adverse, adverse);
                        if (tape.FirstBarrier == null && (favorable >= 8 || adverse >= 8))
                            tape.FirstBarrier = favorable >= 8 && adverse >= 8 ? "Both in same bar"
                                : favorable >= 8 ? "Favorable first" : "Adverse first";
                    }
                    review.Tape.EffortScore = review.EffortScore;
                    review.Tape.DepthSampled = review.DepthValid;
                    review.Tape.Context = (review.EffortLabel ?? review.Zone);
                    _tapeJournal.Add(review.Tape);
                }
                if (review.BullAudit != null || review.BearAudit != null)
                {
                    review.AuditBias = _snapshot.AllowedDirection;
                    _candidateJournal.Add(review);
                }
            }

            void Measure(DeepEffortsEngine.CandidateAudit candidate, double entry)
            {
                if (candidate == null) return;
                bool bull = candidate.Direction > 0;
                double favorable = (bull ? review.High - entry : entry - review.Low) / TickSize;
                double adverse = (bull ? entry - review.Low : review.High - entry) / TickSize;
                candidate.Favorable = Math.Max(candidate.Favorable, favorable);
                candidate.Adverse = Math.Max(candidate.Adverse, adverse);
                candidate.ObservedBars++;
                if (candidate.FirstBarrier == null && (favorable >= 8 || adverse >= 8))
                    candidate.FirstBarrier = favorable >= 8 && adverse >= 8 ? "Both in same bar"
                        : favorable >= 8 ? "Favorable first" : "Adverse first";
            }
        }

        // Called under the visual lock after all studies have processed the closed bar.
        private void CaptureContextAudit(BarReview review)
        {
            var row = new ContextAuditRow
            {
                Time = review.Time, Bar = review.Bar, Close = review.Close, Bias = _snapshot.AllowedDirection, EffortScore = review.EffortScore,
                DepthSampled = review.DepthValid, Events = review.Events,
                BullSources = review.BullAudit?.Sources, BearSources = review.BearAudit?.Sources
            };

            foreach (var zone in _saturationZones) Add(AuditLevels.Absorption, zone.BottomPrice, zone.TopPrice);
            for (int i = _closedSaturationZones.Count - 1; i >= 0 && _closedSaturationZones[i].EndBarIdx == review.Bar; i--)
                Add(AuditLevels.Absorption, _closedSaturationZones[i].BottomPrice, _closedSaturationZones[i].TopPrice);
            foreach (var zone in _activeImbalanceZones) Add(AuditLevels.Stack, zone.BottomPrice, zone.TopPrice);
            for (int i = _closedImbalanceZones.Count - 1; i >= 0 && _closedImbalanceZones[i].EndBarIdx == review.Bar; i--)
                Add(AuditLevels.Stack, _closedImbalanceZones[i].BottomPrice, _closedImbalanceZones[i].TopPrice);
            foreach (var zone in _retest50Zones)
                if (!zone.IsFrozen || zone.EndBarIdx == review.Bar)
                    Add(AuditLevels.Retest50, zone.ZoneBottom, zone.ZoneTop);
            foreach (var zone in _effortZones)
                if (zone.EndBar < 0 || zone.EndBar == review.Bar)
                    Add(AuditLevels.Effort, zone.Bottom, zone.Top);
            if (review.HvnPeak > 0) Add(AuditLevels.NearestHvn, review.HvnLow, review.HvnHigh);

            if (_reviews.TryGetValue(review.Bar - 1, out var prior) && prior.SessionStart == review.SessionStart)
            {
                Line(AuditLevels.SessionVwap, prior.SessionVwap);
                if (prior.SessionVwapDeviation >= TickSize)
                    for (int band = 1; band <= 3; band++)
                    {
                        Line(AuditLevels.VwapBand, prior.SessionVwap + band * prior.SessionVwapDeviation);
                        Line(AuditLevels.VwapBand, prior.SessionVwap - band * prior.SessionVwapDeviation);
                    }
                Line(AuditLevels.SessionPoc, prior.Poc);
                Line(AuditLevels.SessionVah, prior.SessionVah);
                Line(AuditLevels.SessionVal, prior.SessionVal);
            }
            Line(AuditLevels.PriorPoc, _priorPoc);
            Line(AuditLevels.PriorVah, _priorVah);
            Line(AuditLevels.PriorVal, _priorVal);
            _contextJournal.Add(row);

            void Line(AuditLevels kind, double price) => Add(kind, price, price);

            void Add(AuditLevels kind, double low, double high)
            {
                if (!(low > 0) || !(high >= low)) return;
                if (review.Low <= high && review.High >= low) row.Touched |= kind;
                double range = 8 * TickSize;
                if (review.Close >= low - range && review.Close <= high + range) row.Nearby |= kind;
            }
        }

        private struct SessionContext
        {
            public DateTime NewYork, Cairo;
            public string Phase, KillZone, Window;
            public bool TokyoCash, LondonCash;
        }

        private SessionContext ReadSessionContext(DateTime chartTime)
        {
            DateTime clock = DateTime.SpecifyKind(chartTime, DateTimeKind.Unspecified);
            DateTime utc = TimeZoneInfo.ConvertTimeToUtc(clock, NinjaTrader.Core.Globals.GeneralOptions.TimeZoneInfo);
            return ClassifySession(utc, _newYorkZone, _cairoZone, _londonZone, _tokyoZone);
        }

        private static SessionContext ClassifySession(DateTime utc, TimeZoneInfo nyZone, TimeZoneInfo cairoZone,
            TimeZoneInfo londonZone, TimeZoneInfo tokyoZone)
        {
            DateTime ny = TimeZoneInfo.ConvertTimeFromUtc(utc, nyZone);
            DateTime london = TimeZoneInfo.ConvertTimeFromUtc(utc, londonZone);
            DateTime tokyo = TimeZoneInfo.ConvertTimeFromUtc(utc, tokyoZone);
            int n = ny.Hour * 60 + ny.Minute, l = london.Hour * 60 + london.Minute, t = tokyo.Hour * 60 + tokyo.Minute;
            bool Weekday(DateTime date) => date.DayOfWeek != DayOfWeek.Saturday && date.DayOfWeek != DayOfWeek.Sunday;
            bool nyDay = Weekday(ny), londonDay = Weekday(london), tokyoDay = Weekday(tokyo);
            bool tokyoCash = tokyoDay && ((t >= 540 && t < 690) || (t >= 750 && t < 930));
            bool londonCash = londonDay && l >= 480 && l < 990;
            bool nyCash = nyDay && n >= 570 && n < 960;
            bool globexEvening = ny.DayOfWeek != DayOfWeek.Saturday && ny.DayOfWeek != DayOfWeek.Friday && n >= 1080;
            bool weekend = !nyDay && !globexEvening || ny.DayOfWeek == DayOfWeek.Friday && n >= 1020;
            string phase = weekend ? "Weekend"
                : nyDay && n >= 1020 && n < 1080 ? "CME break"
                : globexEvening && n < 1110 ? "Globex reopen"
                : nyCash ? (n < 600 ? "NY open" : n < 690 ? "NY morning" : n < 810 ? "NY midday"
                    : n < 900 ? "NY afternoon" : "NY final hour")
                : nyDay && n >= 960 && n < 1020 ? "US post-close"
                : nyDay && n >= 510 && n < 570 ? (n < 540 ? "08:30 window" : "US pre-open")
                : londonCash && l < 540 ? "London open"
                : tokyoCash && londonCash ? "Asia-London overlap"
                : londonCash ? "London session" : tokyoCash ? "Tokyo session" : "Overnight";

            string killZone = weekend ? "" : n >= 1200 ? "Asia"
                : nyDay && n >= 120 && n < 300 ? "London"
                : nyDay && n >= 420 && n < 600 ? "NY AM"
                : nyDay && n >= 810 && n < 960 ? "NY PM" : "";
            string window = nyDay && n >= 510 && n < 540 ? "08:30 data watch"
                : nyCash && n >= 600 && n < 615 ? "10:00 data watch"
                : nyCash && n >= 840 && n < 870 ? "14:00 Fed watch"
                : nyCash && n >= 870 && n < 900 ? "14:30 Fed watch"
                : nyCash && n >= 950 ? "Cash close auction"
                : nyDay && n >= 960 && n < 970 ? "After cash close" : "";

            return new SessionContext
            {
                NewYork = ny, Cairo = TimeZoneInfo.ConvertTimeFromUtc(utc, cairoZone),
                Phase = phase, KillZone = killZone, Window = window, TokyoCash = tokyoCash, LondonCash = londonCash
            };
        }

        private static string ClockStamp(DateTime time) => time.ToString("yyyy-MM-dd HH:mm:ss.fff",
            System.Globalization.CultureInfo.InvariantCulture);

        private void SaveSessionJournal(string stem)
        {
            ContextAuditRow[] rows;
            TapeBar[] tape;
            lock (_visualLock)
            {
                rows = _contextJournal.ToArray();
                tape = _tapeJournal.ToArray();
            }
            var tapeByBar = tape.ToDictionary(item => item.Bar);
            using (var writer = OpenCsv(stem + "_sessions.csv"))
            {
                writer.WriteLine("SessionPhase,Bars,L2SampledBars,AbsorptionTouches,StackTouches,Retest50Touches,EffortTouches,HvnTouches,MeasuredTapeBars,FastTapeBars,EffortSignalBars,MedianCloseToCloseSeconds");
                foreach (var group in rows.GroupBy(row => ReadSessionContext(row.Time).Phase).OrderBy(group => group.Key))
                {
                    var measured = group.Where(row => tapeByBar.ContainsKey(row.Bar))
                        .Select(row => tapeByBar[row.Bar]).ToArray();
                    var seconds = measured.Where(item => item.Seconds > 0)
                        .Select(item => item.Seconds.Value).OrderBy(value => value).ToArray();
                    double? median = seconds.Length == 0 ? (double?)null
                        : (seconds[(seconds.Length - 1) / 2] + seconds[seconds.Length / 2]) / 2;
                    WriteCsv(writer, group.Key, group.Count(), group.Count(row => row.DepthSampled),
                        group.Count(row => (row.Touched & AuditLevels.Absorption) != 0),
                        group.Count(row => (row.Touched & AuditLevels.Stack) != 0),
                        group.Count(row => (row.Touched & AuditLevels.Retest50) != 0),
                        group.Count(row => (row.Touched & AuditLevels.Effort) != 0),
                        group.Count(row => (row.Touched & AuditLevels.NearestHvn) != 0),
                        measured.Count(item => item.Ratio.HasValue),
                        measured.Count(item => item.Fast), group.Count(row => row.EffortScore != 0), median);
                }
            }
        }

        private void SaveContextJournal(string stem)
        {
            ContextAuditRow[] bars;
            lock (_visualLock) bars = _contextJournal.ToArray();
            using (var writer = OpenCsv(stem + "_context.csv"))
            {
                writer.WriteLine("ChartTime,Bar,Close,Bias,L2Sampled,NearbyWithin8Ticks,TouchedByBarRange,BullEvaluationSources,BearEvaluationSources,Events,NewYorkTime,CairoTime,SessionPhase,KillZone,ClockWindow,TokyoCashWindow,LondonCashWindow");
                foreach (var bar in bars)
                {
                    var session = ReadSessionContext(bar.Time);
                    WriteCsv(writer, bar.Time.ToString("O"), bar.Bar, bar.Close, bar.Bias, bar.DepthSampled,
                        bar.Nearby, bar.Touched, bar.BullSources, bar.BearSources, bar.Events,
                        ClockStamp(session.NewYork), ClockStamp(session.Cairo), session.Phase, session.KillZone,
                        session.Window, session.TokyoCash, session.LondonCash);
                }
            }
        }

        private void SaveTapeJournal(string stem)
        {
            if (!EnableTapeSpeed) return;
            using (var writer = OpenCsv(stem + "_tape.csv"))
            {
                writer.WriteLine("ChartTime,Bar,SessionStartBar,Close,CloseToCloseSeconds,Trades,Volume,Delta,DeltaPct,TradesPerSecond,ContractsPerSecond,DeltaPerSecond,BodyTicks,RangeTicks,RateMetric,RateVsMedian,Fast,Direction,Response,Streak,EffortScore,Context,L2Sampled,ObservedBars,MaxUpTicks,MaxDownTicks,FavorableTicks,AdverseTicks,First8TickBarrier,NewYorkTime,CairoTime,SessionPhase,KillZone,ClockWindow");
                foreach (var tape in _tapeJournal)
                {
                    var session = ReadSessionContext(tape.Time);
                    WriteCsv(writer, tape.Time.ToString("O"), tape.Bar, tape.Session, tape.Close,
                        tape.Seconds, tape.Trades, tape.Volume, tape.Delta, tape.DeltaPct, tape.TradesPerSecond,
                        tape.ContractsPerSecond, tape.DeltaPerSecond, tape.BodyTicks, tape.RangeTicks,
                        TapeRateMetric, tape.Ratio, tape.Fast, tape.Direction, tape.Response, tape.Streak,
                        tape.EffortScore, tape.Context, tape.DepthSampled, tape.Observed,
                        tape.Fast ? (double?)tape.MaxUpTicks : null, tape.Fast ? (double?)tape.MaxDownTicks : null,
                        tape.Direction == 0 ? (double?)null : tape.Favorable,
                        tape.Direction == 0 ? (double?)null : tape.Adverse,
                        tape.FirstBarrier ?? (tape.Direction == 0 ? "" : tape.Observed < 5 ? "Incomplete" : "Neither"),
                        ClockStamp(session.NewYork), ClockStamp(session.Cairo), session.Phase, session.KillZone, session.Window);
                }
            }
        }

        private void SaveCvdJournal(string stem)
        {
            DeepEffortsEngine.CvdAuditEvent[] events;
            lock (_visualLock) events = _cvdJournal.ToArray();
            using (var writer = OpenCsv(stem + "_cvd.csv"))
            {
                writer.WriteLine("ChartTime,DetectionBar,Direction,Source,Tier,ReferenceBar,BarsSinceReference,ReferencePrice,CurrentPrice,ReferenceCvd,CurrentCvd");
                foreach (var item in events)
                    WriteCsv(writer, item.Time.ToString("O"), item.DetectionBar, item.Direction > 0 ? "Bullish" : "Bearish",
                        item.Source, item.Tier, item.ReferenceBar, item.DetectionBar - item.ReferenceBar,
                        item.ReferencePrice, item.CurrentPrice, item.ReferenceCvd, item.CurrentCvd);
            }
        }

        private void SaveCandidateJournal(string stem)
        {
            BarReview[] bars;
            lock (_visualLock) bars = _candidateJournal.ToArray();
            using (var settings = OpenCsv(stem + "_settings.csv"))
            {
                settings.WriteLine("Setting,Value");
                WriteCsv(settings, "Instrument", Instrument.FullName);
                WriteCsv(settings, "BarsPeriod", BarsPeriod);
                WriteCsv(settings, "TradingHours", Bars.TradingHours.Name);
                WriteCsv(settings, "ChartTimeZone", NinjaTrader.Core.Globals.GeneralOptions.TimeZoneInfo.Id);
                WriteCsv(settings, "Session windows", "Regular weekday reference hours; no holiday, early close or release calendar");
                WriteCsv(settings, "Candidate horizon", 5);
                WriteCsv(settings, "Candidate barriers in ticks", 8);
                foreach (PropertyDescriptor property in TypeDescriptor.GetProperties(this))
                    if (property.IsBrowsable && (property.Name.StartsWith("DeepEffort", StringComparison.Ordinal)
                        || property.Name.StartsWith("UseEffort", StringComparison.Ordinal)
                        || property.Name.StartsWith("StackedImbalance", StringComparison.Ordinal)
                        || property.Name.StartsWith("Tape", StringComparison.Ordinal) || property.Name == nameof(EnableTapeSpeed) || property.Name == nameof(VwapAnchor)))
                        WriteCsv(settings, property.DisplayName, property.GetValue(this));
            }

            var summaryRows = new List<(string Segment, string Pattern, string Decision, DeepEffortsEngine.CandidateAudit Audit)>();
            using (var candidates = OpenCsv(stem + "_candidates.csv"))
            {
                candidates.WriteLine("ChartTime,NewYorkTime,SessionSegment,Bar,Direction,Pattern,Decision,Score,ZonePoints,CvdPoints,PatternPoints,ExtraPoints,Sources,Bias,SignalBarClose,BarDelta,PriorDeltaLow,PriorDeltaHigh,DeltaResponse,ObservedBars,FavorableTicks,AdverseTicks,First8TickBarrier,CvdSource,CvdDetectionBar,CvdAgeBars,CairoTime,KillZone,ClockWindow,ExperimentalBboStatus,ExperimentalBboMidTicks,ExperimentalBboImbalance,BboSource");
                foreach (var bar in bars)
                {
                    WriteCandidate(bar, bar.BullAudit);
                    WriteCandidate(bar, bar.BearAudit);
                }

                void WriteCandidate(BarReview bar, DeepEffortsEngine.CandidateAudit candidate)
                {
                    if (candidate == null) return;
                    var session = ReadSessionContext(bar.Time);
                    string segment = session.Phase;
                    string decision = candidate.Decision == "Eligible"
                        ? (Math.Sign(bar.EffortScore) == candidate.Direction ? "Accepted" : "Other side selected")
                        : candidate.Decision;
                    summaryRows.Add((segment, candidate.Pattern, decision, candidate));
                    WriteCsv(candidates, bar.Time.ToString("O"), session.NewYork.ToString("O"), segment, bar.Bar,
                        candidate.Direction > 0 ? "Long" : "Short", candidate.Pattern, decision, candidate.Score,
                        candidate.ZonePoints, candidate.CvdPoints, candidate.PatternPoints, candidate.ExtraPoints, candidate.Sources,
                        bar.AuditBias, bar.Close, bar.Delta, bar.LowerProfileDelta, bar.UpperProfileDelta, bar.DeltaResponse,
                        candidate.ObservedBars, candidate.Favorable, candidate.Adverse,
                        candidate.FirstBarrier ?? (candidate.ObservedBars < 5 ? "Incomplete" : "Neither"),
                        candidate.CvdSource, candidate.CvdDetectionBar, bar.Bar - candidate.CvdDetectionBar,
                        ClockStamp(session.Cairo), session.KillZone, session.Window,
                        Math.Sign(bar.EffortScore) == candidate.Direction ? bar.ExperimentalBboStatus : null,
                        Math.Sign(bar.EffortScore) == candidate.Direction && bar.ExperimentalBboStatus != "Unavailable" && bar.ExperimentalBboStatus != null ? (double?)bar.ExperimentalBboMidTicks : null,
                        Math.Sign(bar.EffortScore) == candidate.Direction && bar.ExperimentalBboStatus != "Unavailable" && bar.ExperimentalBboStatus != null ? (double?)bar.ExperimentalBboImbalance : null,
                        Math.Sign(bar.EffortScore) == candidate.Direction ? bar.ExperimentalBboSource : null);
                }
            }
            using (var summary = OpenCsv(stem + "_summary.csv"))
            {
                summary.WriteLine("SessionSegment,Pattern,Decision,Score,Candidates,CompleteWindows,AverageFavorableTicks,AverageAdverseTicks,FavorableFirst,AdverseFirst,BothInSameBar,Neither");
                foreach (var group in summaryRows.GroupBy(row => (row.Segment, row.Pattern, row.Decision, row.Audit.Score))
                    .OrderBy(group => group.Key.Segment).ThenBy(group => group.Key.Pattern).ThenBy(group => group.Key.Score))
                {
                    var complete = group.Where(row => row.Audit.ObservedBars == 5).Select(row => row.Audit).ToArray();
                    WriteCsv(summary, group.Key.Segment, group.Key.Pattern, group.Key.Decision, group.Key.Score,
                        group.Count(), complete.Length,
                        complete.Length > 0 ? (double?)complete.Average(row => row.Favorable) : null,
                        complete.Length > 0 ? (double?)complete.Average(row => row.Adverse) : null,
                        complete.Count(row => row.FirstBarrier == "Favorable first"),
                        complete.Count(row => row.FirstBarrier == "Adverse first"),
                        complete.Count(row => row.FirstBarrier == "Both in same bar"),
                        complete.Count(row => row.FirstBarrier == null));
                }
            }
        }

        private static StreamWriter OpenCsv(string path)
        {
            return new StreamWriter(path, false, new System.Text.UTF8Encoding(true));
        }

        private static void WriteCsv(StreamWriter writer, params object[] values)
        {
            writer.WriteLine(string.Join(",", values.Select(value => "\"" +
                (Convert.ToString(value, System.Globalization.CultureInfo.InvariantCulture) ?? string.Empty)
                    .Replace("\"", "\"\"") + "\"")));
        }

        private void CaptureAuditZones(int bar)
        {
            foreach (var zone in _saturationZones)
                Add("Absorption", zone.StartBarIdx, -1, zone.IsBull, zone.BottomPrice, zone.TopPrice, zone.BaseLabel);
            for (int i = _closedSaturationZones.Count - 1; i >= 0 && _closedSaturationZones[i].EndBarIdx == bar; i--)
            {
                var zone = _closedSaturationZones[i];
                Add("Absorption", zone.StartBarIdx, bar, zone.IsBull, zone.BottomPrice, zone.TopPrice, "Closed");
            }
            foreach (var zone in _activeImbalanceZones)
                Add("Stack", zone.StartBarIdx, -1, zone.IsBull, zone.BottomPrice, zone.TopPrice,
                    $"TouchBar={zone.FirstTouchBar}; HoldBar={zone.HoldBar}");
            for (int i = _closedImbalanceZones.Count - 1; i >= 0 && _closedImbalanceZones[i].EndBarIdx == bar; i--)
            {
                var zone = _closedImbalanceZones[i];
                Add("Stack", zone.StartBarIdx, bar, zone.IsBull, zone.BottomPrice, zone.TopPrice, "Broken");
            }
            foreach (var zone in _retest50Zones)
                if (!zone.IsFrozen || zone.EndBarIdx == bar)
                    Add("Retest50", zone.StartBarIdx, zone.IsFrozen ? zone.EndBarIdx : -1, zone.IsBull,
                        zone.ZoneBottom, zone.ZoneTop, FormattableString.Invariant(
                            $"Mid={zone.Mid50Price}; Origin={zone.OriginPrice}; Extreme={zone.ExtremePrice}; Tapped={zone.IsTapped}; Invalidated={zone.IsInvalidated}"));
            foreach (var zone in _effortZones)
                if (zone.EndBar < 0 || zone.EndBar == bar)
                    Add("Effort", zone.StartBar, zone.EndBar, zone.IsBullish, zone.Bottom, zone.Top, null);
            if (_atasHvnStudy != null)
                foreach (var zone in _atasHvnStudy.GetVisible(bar, bar, false))
                    if (zone.TouchBar < 0 || zone.TouchBar == bar)
                        _zoneJournal.Add((bar, "HVN", zone.StartBar, zone.TouchBar, 0,
                            FromTickKey(zone.Low), FromTickKey(zone.High), FormattableString.Invariant(
                                $"Peak={zone.Peak}; POC={zone.IsPoc}; Ask={zone.Ask}; Bid={zone.Bid}")));

            void Add(string type, int start, int end, bool bull, double low, double high, string state)
                => _zoneJournal.Add((bar, type, start, end, bull ? 1 : -1, low, high, state));
        }

        private void SaveFullAudit(string stem)
        {
            using (var markers = OpenCsv(stem + "_markers.csv"))
            using (var zones = OpenCsv(stem + "_zones.csv"))
            using (var bars = OpenCsv(stem + "_bars_full.csv"))
            using (var snapshots = OpenCsv(stem + "_snapshots.csv"))
            using (var properties = OpenCsv(stem + "_all_settings.csv"))
            {
                markers.WriteLine("LastMarketTimeAtCapture,Bar,Type,Direction,Price,Text,Star");
                zones.WriteLine("Bar,Type,StartBar,EndBar,Direction,Low,High,State");
                var barFields = typeof(BarReview).GetFields().Where(field => field.FieldType.IsValueType || field.FieldType == typeof(string)).ToArray();
                var snapshotFields = typeof(ContextBrainSnapshot).GetFields();
                WriteCsv(bars, barFields.Select(field => (object)field.Name).ToArray());
                WriteCsv(snapshots, new object[] { "Bar", "Publication" }.Concat(snapshotFields.Select(field => (object)field.Name)).ToArray());
                properties.WriteLine("Name,Value");
                foreach (PropertyDescriptor property in TypeDescriptor.GetProperties(this))
                    if (property.IsBrowsable && (property.PropertyType.IsPrimitive || property.PropertyType.IsEnum
                        || property.PropertyType == typeof(string) || typeof(Brush).IsAssignableFrom(property.PropertyType))
                        && property.Attributes[typeof(DisplayAttribute)] is DisplayAttribute)
                        WriteCsv(properties, property.Name, property.GetValue(this));

                (DateTime Time, ChartMarker Marker)[] markerRows;
                (int Bar, string Type, int Start, int End, int Direction, double Low, double High, string State)[] zoneRows;
                BarReview[] barRows;
                lock (_visualLock)
                {
                    markerRows = _markerJournal.ToArray();
                    zoneRows = _zoneJournal.ToArray();
                    barRows = _fullBarJournal.ToArray();
                }
                foreach (var row in markerRows)
                    WriteCsv(markers, row.Time == DateTime.MinValue ? "" : row.Time.ToString("O"), row.Marker.BarIdx,
                        row.Marker.Kind, row.Marker.IsBull ? "Bull" : "Bear", row.Marker.Price, row.Marker.CustomTag, row.Marker.IsStar);
                foreach (var row in zoneRows)
                    WriteCsv(zones, row.Bar, row.Type, row.Start, row.End, row.Direction, row.Low, row.High, row.State);
                foreach (var row in barRows)
                    WriteCsv(bars, barFields.Select(field => Stamp(field.GetValue(row))).ToArray());
                foreach (var row in _snapshotJournal.ToArray())
                    WriteCsv(snapshots, new object[] { row.Bar, row.Source }
                        .Concat(snapshotFields.Select(field => Stamp(field.GetValue(row.Snapshot)))).ToArray());
            }
            object Stamp(object value) => value is DateTime time ? time.ToString("O") : value;
        }

        private string CreateAuditStem()
        {
            string path = Path.Combine(NinjaTrader.Core.Globals.UserDataDir, "db", "ContextBrainReview");
            Directory.CreateDirectory(path);
            string name = string.Concat(Instrument.FullName.Select(c => char.IsLetterOrDigit(c) ? c : '_'));
            return Path.Combine(path, $"{name}_{DateTime.UtcNow:yyyyMMdd_HHmmssfff}_{Guid.NewGuid():N}");
        }

        private void StartWireAudit()
        {
            if (_wireAuditQueue != null || Instrument == null) return;
            try
            {
                _auditStem = CreateAuditStem();
                if (_compactPlaybackReport) return;
                _wireCaptureStartedUtc = DateTime.UtcNow;
                _wireFirstBar = _currentBarIdx;
                _wirePlayback = Connection.PlaybackConnection != null;
                var queue = new System.Collections.Concurrent.BlockingCollection<WireAuditRow>(65536);
                _wireAuditQueue = queue;
                string stem = _auditStem;
                _wireAuditWorker = System.Threading.Tasks.Task.Run(() => WriteWireAudit(queue, stem));
                QueueWire(new WireAuditRow { Kind = "CaptureStart", Bar = _wireFirstBar,
                    Operation = _wirePlayback ? "Playback" : "Realtime" });
            }
            catch (Exception ex) { Print($"ContextBrain market capture: {ex.Message}"); }
        }

        private void QueueWire(WireAuditRow row)
        {
            var queue = _wireAuditQueue;
            if (queue == null) return;
            if (!FullRawMarketJournal && (row.Kind == "Depth" || row.Kind == "Footprint"
                || (row.Kind == "Quote" && !CapturePlaybackQuotes))) return;
            row.Sequence = System.Threading.Interlocked.Increment(ref _wireSequence);
            row.ReceivedUtc = DateTime.UtcNow;
            try
            {
                if (!queue.TryAdd(row)) System.Threading.Interlocked.Increment(ref _wireDropped);
            }
            catch (InvalidOperationException)
            {
                // A late market callback can overlap the indicator's termination.
            }
        }

        private void WriteWireAudit(System.Collections.Concurrent.BlockingCollection<WireAuditRow> queue, string stem)
        {
            string status = "Complete";
            DateTime? first = null, last = null;
            try
            {
                using (var writer = OpenCsv(stem + "_market_events.csv"))
                {
                    writer.WriteLine("Sequence,ReceivedUtc,MarketTime,BarHint,Kind,Side,Operation,Position,Price,Volume,Bid,Ask,BidContracts,AskContracts,Text,Detail");
                    DateTime flush = DateTime.UtcNow.AddSeconds(1);
                    while (!queue.IsCompleted)
                    {
                        if (queue.TryTake(out var row, 250))
                        {
                            WriteCsv(writer, row.Sequence, row.ReceivedUtc.ToString("O"),
                                row.MarketTime == DateTime.MinValue ? "" : row.MarketTime.ToString("O"), row.Bar,
                                row.Kind, row.Side, row.Operation, row.Kind == "Depth" ? (int?)row.Position : null,
                                row.Price, row.Volume, row.Bid, row.Ask,
                                row.Kind == "Footprint" ? (long?)row.BidContracts : null,
                                row.Kind == "Footprint" ? (long?)row.AskContracts : null, row.Text, row.Detail);
                            first = first ?? row.ReceivedUtc;
                            last = row.ReceivedUtc;
                            _wireWritten++;
                            if (row.Kind == "Trade") _wireTrades++;
                            else if (row.Kind == "Depth") _wireDepth++;
                            else if (row.Kind == "Quote") _wireQuotes++;
                            else if (row.Kind == "BarClose") _wireBarCloses++;
                            else if (row.Kind == "Footprint") _wireFootprint++;
                        }
                        if (DateTime.UtcNow >= flush)
                        {
                            writer.Flush();
                            flush = DateTime.UtcNow.AddSeconds(1);
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                status = "Write error: " + ex.Message;
                System.Threading.Interlocked.CompareExchange(ref _wireAuditQueue, null, queue);
                System.Threading.Interlocked.Add(ref _wireDropped, queue.Count + 1);
            }
            try
            {
                using (var writer = OpenCsv(stem + "_capture_health.csv"))
                {
                    writer.WriteLine("Field,Value");
                    WriteCsv(writer, "Status", status);
                    WriteCsv(writer, "Mode", _wirePlayback ? "Playback" : "Realtime");
                    WriteCsv(writer, "Raw detail", FullRawMarketJournal ? "Full" : "Compact");
                    WriteCsv(writer, "Playback quote updates requested", ResearchPlaybackQuoteUpdates);
                    WriteCsv(writer, "CaptureStartedUtc", _wireCaptureStartedUtc.ToString("O"));
                    WriteCsv(writer, "FirstObservedBarAtStartup", _wireFirstBar);
                    WriteCsv(writer, "FirstWrittenUtc", first?.ToString("O"));
                    WriteCsv(writer, "LastWrittenUtc", last?.ToString("O"));
                    WriteCsv(writer, "WrittenRows", _wireWritten);
                    WriteCsv(writer, "TradeRows", _wireTrades);
                    WriteCsv(writer, "QuoteRows", _wireQuotes);
                    WriteCsv(writer, "DepthRows", _wireDepth);
                    WriteCsv(writer, "BarCloseRows", _wireBarCloses);
                    WriteCsv(writer, "FootprintRows", _wireFootprint);
                    WriteCsv(writer, "Timestamp basis", "Sequence is callback receipt order; historical bars precede live capture");
                    WriteCsv(writer, "DroppedQueueRows", System.Threading.Interlocked.Read(ref _wireDropped));
                }
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }

        private void StopWireAudit()
        {
            var queue = _wireAuditQueue;
            if (queue == null) return;
            QueueWire(new WireAuditRow { Kind = "CaptureStop", Bar = _currentBarIdx });
            _wireAuditQueue = null;
            queue.CompleteAdding();
            if (_wireAuditWorker != null && !_wireAuditWorker.Wait(TimeSpan.FromSeconds(2)))
                Print("ContextBrain market capture is finishing in the background.");
        }

        private void SaveAnalyticalJournal()
        {
            BarReview[] recorded;
            lock (_visualLock)
                recorded = _reviews.Values.Where(r => r.FollowDirection != 0 || r.Signal != 0 || r.ReclaimDirection != 0 || !string.IsNullOrEmpty(r.Events))
                    .OrderBy(r => r.Bar).ToArray();
            if (Instrument == null || Bars == null) return;
            try
            {
                string stem = _auditStem ?? CreateAuditStem();
                string file = stem + ".csv";
                SaveCandidateJournal(stem);
                SaveFullAudit(stem);
                SaveContextJournal(stem);
                SaveSessionJournal(stem);
                SaveCvdJournal(stem);
                SaveTapeJournal(stem);
                using (var writer = OpenCsv(file))
                {
                    writer.WriteLine("MarketTime,Bar,Close,Delta,Zone,Level,BuyAtLevel,SellAtLevel,L2Sampled,AnalyticalSignal,Reclaim,ReclaimCloseMoveAfter3BarsTicks,Events,Read,DeltaResponse,FollowEvent,FollowDirection,FollowStatus,FavorableTicks,AdverseTicks");
                    foreach (var bar in recorded)
                        writer.WriteLine(FormattableString.Invariant($"{bar.Time:O},{bar.Bar},{bar.Close},{bar.Delta},{bar.Zone},{bar.Level},{bar.BuyAtLevel},{bar.SellAtLevel},{bar.DepthValid},{bar.Signal},{bar.ReclaimDirection},{bar.ReclaimFollowThrough},{bar.Events?.Replace(',', ' ')},{bar.Read?.Replace(',', ' ')},{bar.DeltaResponse},{bar.FollowEvent},{bar.FollowDirection},{bar.FollowResult ?? (bar.FollowDirection == 0 ? string.Empty : "Pending")},{bar.FavorableTicks},{bar.AdverseTicks}"));
                }
            }
            catch (Exception ex) { Print($"ContextBrain journal: {ex.Message}"); }
        }


        private void SpawnImpulse50RetestZone(bool isBull, bool isBosLeg)
        {
            if (!EnableAuto50Retest || (isBosLeg && !Enable50RetestOnBos) || CurrentBar < 5) return;

            double originPx, extremePx;
            if (isBull)
            {
                extremePx = High[0];
                SwingPoint recentSw = _swingLows.LastOrDefault(s => CurrentBar - s.BarIdx <= 26);
                originPx = recentSw != null ? recentSw.Price : Low[0];
                for (int i = 0; i <= Math.Min(14, CurrentBar); i++) if (Low[i] < originPx) originPx = Low[i];
            }
            else
            {
                extremePx = Low[0];
                SwingPoint recentSw = _swingHighs.LastOrDefault(s => CurrentBar - s.BarIdx <= 26);
                originPx = recentSw != null ? recentSw.Price : High[0];
                for (int i = 0; i <= Math.Min(14, CurrentBar); i++) if (High[i] > originPx) originPx = High[i];
            }

            double legSpan = Math.Abs(extremePx - originPx);
            if (legSpan < MinChochImpulsePts) return;

            double mid50  = RoundTick(isBull ? (originPx + legSpan * 0.50)  : (originPx - legSpan * 0.50));
            double fib382 = RoundTick(isBull ? (extremePx - legSpan * 0.382) : (extremePx + legSpan * 0.382));
            double fib550 = RoundTick(isBull ? (extremePx - legSpan * 0.550) : (extremePx + legSpan * 0.550));

            lock (_visualLock)
            {
                var existingSame = _retest50Zones.LastOrDefault(r => !r.IsFrozen && !r.IsTapped && r.IsBull == isBull);
                if (existingSame != null)
                {
                    if (isBull ? (extremePx > existingSame.ExtremePrice) : (extremePx < existingSame.ExtremePrice))
                    {
                        existingSame.ExtremePrice = extremePx;
                        existingSame.OriginPrice  = isBull ? Math.Max(existingSame.OriginPrice, originPx) : Math.Min(existingSame.OriginPrice, originPx);
                        double sp = Math.Abs(existingSame.ExtremePrice - existingSame.OriginPrice);
                        if (sp >= MinChochImpulsePts)
                        {
                            existingSame.Mid50Price = RoundTick(isBull ? (existingSame.OriginPrice + sp * 0.50) : (existingSame.OriginPrice - sp * 0.50));
                            double f3 = RoundTick(isBull ? (existingSame.ExtremePrice - sp * 0.382) : (existingSame.ExtremePrice + sp * 0.382));
                            double f5 = RoundTick(isBull ? (existingSame.ExtremePrice - sp * 0.550) : (existingSame.ExtremePrice + sp * 0.550));
                            existingSame.ZoneTop = Math.Max(f3, f5); existingSame.ZoneBottom = Math.Min(f3, f5); existingSame.EndBarIdx = CurrentBar;
                        }
                    }
                    return;
                }

                for (int i = 0; i < _retest50Zones.Count; i++)
                    if (!_retest50Zones[i].IsFrozen) { _retest50Zones[i].IsFrozen = true; _retest50Zones[i].EndBarIdx = CurrentBar; }

                _retest50Zones.Add(new Retest50Zone
                {
                    StartBarIdx = CurrentBar, EndBarIdx = CurrentBar, OriginPrice = originPx, ExtremePrice = extremePx,
                    Mid50Price = mid50, ZoneTop = Math.Max(fib382, fib550), ZoneBottom = Math.Min(fib382, fib550),
                    IsBull = isBull, IsBosLeg = isBosLeg
                });
                if (_retest50Zones.Count > 28) _retest50Zones.RemoveAt(0);
            }
        }

        private void UpdateRetest50Zones()
        {
            bool bullOfNow = (_earlyAbsDir == 1 || _lastStructureEvent == 3 || _lastZoneRxnDir == 1);
            bool bearOfNow = (_earlyAbsDir == -1 || _lastStructureEvent == -3 || _lastZoneRxnDir == -1);
            var markersToAdd = new List<ChartMarker>();

            lock (_visualLock)
            {
                for (int i = 0; i < _retest50Zones.Count; i++)
                {
                    Retest50Zone r = _retest50Zones[i];
                    if (r.IsFrozen) continue;
                    r.EndBarIdx = CurrentBar;

                    if (!r.IsTapped && (CurrentBar - r.StartBarIdx) <= 8)
                    {
                        if (r.IsBull && High[0] > r.ExtremePrice)
                        {
                            r.ExtremePrice = High[0]; double sp = r.ExtremePrice - r.OriginPrice;
                            r.Mid50Price = RoundTick(r.OriginPrice + sp * 0.50);
                            r.ZoneTop = RoundTick(r.ExtremePrice - sp * 0.382); r.ZoneBottom = RoundTick(r.ExtremePrice - sp * 0.550);
                        }
                        else if (!r.IsBull && Low[0] < r.ExtremePrice)
                        {
                            r.ExtremePrice = Low[0]; double sp = r.OriginPrice - r.ExtremePrice;
                            r.Mid50Price = RoundTick(r.OriginPrice - sp * 0.50);
                            r.ZoneTop = RoundTick(r.ExtremePrice + sp * 0.550); r.ZoneBottom = RoundTick(r.ExtremePrice + sp * 0.382);
                        }
                    }

                    if (r.IsBull ? (Close[0] < r.OriginPrice - TickSize * 2) : (Close[0] > r.OriginPrice + TickSize * 2))
                    { r.IsInvalidated = true; r.IsFrozen = true; continue; }

                    if (!r.IsTapped && CurrentBar > r.StartBarIdx)
                    {
                        bool tapped = r.IsBull
                            ? (Low[0] <= r.ZoneTop && Low[0] >= r.OriginPrice && Close[0] >= r.ZoneBottom - TickSize * 4)
                            : (High[0] >= r.ZoneBottom && High[0] <= r.OriginPrice && Close[0] <= r.ZoneTop + TickSize * 4);

                        if (tapped)
                        {
                            bool hasConf = r.IsBull ? bullOfNow : bearOfNow;
                            r.IsTapped = true; r.HasOfConfluence = hasConf; r.IsFrozen = true; r.EndBarIdx = CurrentBar;
                            _retest50SignalSeries[0] = r.IsBull ? (hasConf ? 2 : 1) : (hasConf ? -2 : -1);
                            string tag = hasConf ? (r.IsBull ? "★ 50% ▲" : "★ 50% ▼") : (r.IsBull ? "50% IN ▲" : "50% IN ▼");

                            markersToAdd.Add(new ChartMarker { BarIdx = CurrentBar, Price = r.IsBull ? Low[0] : High[0], IsBull = r.IsBull, IsStar = hasConf, Kind = MarkerKind.Retest50Entry, CustomTag = tag });
                            _activeSetupBanner = $"{(hasConf ? "★ A+ " : "")}{(r.IsBull ? "LONG" : "SHORT")} 50% EQUILIBRIUM @ {r.Mid50Price:0.00}";
                            _setupBannerDecayBars = 5;
                            continue;
                        }
                    }

                    if (CurrentBar - r.StartBarIdx >= 26) r.IsFrozen = true;
                }
            }

            for (int i = 0; i < markersToAdd.Count; i++)
                AddChartMarker(markersToAdd[i].BarIdx, markersToAdd[i].Price, markersToAdd[i].IsBull, markersToAdd[i].Kind, markersToAdd[i].CustomTag, markersToAdd[i].IsStar);
        }

        private void DetectEarlyInstitutionalAbsorption(double barTotalVol, long barDelta, long lowerClusterVol, long upperClusterVol, double maxLowerPx, double maxUpperPx)
        {
            if (_earlyAbsDecayBars > 0 && --_earlyAbsDecayBars == 0) { _earlyAbsDir = 0; _earlyAbsPrice = 0; _earlyAbsText = string.Empty; }
            if (CurrentBar < AbsorptionCvdLookback + 2 || _recentBarVols.Count < 6) return;

            bool highTotalVol = barTotalVol >= _recentBarVols.Average() * AbsorptionVolMultiplier;
            double lowPct = (lowerClusterVol / barTotalVol) * 100.0, hiPct = (upperClusterVol / barTotalVol) * 100.0;
            double prevMinPx = double.MaxValue, prevMaxPx = double.MinValue, prevMinCvd = double.MaxValue, prevMaxCvd = double.MinValue;

            for (int b = 1; b <= AbsorptionCvdLookback; b++)
            {
                if (Low[b] < prevMinPx) prevMinPx = Low[b]; if (High[b] > prevMaxPx) prevMaxPx = High[b];
                if (_cvdClose[b] < prevMinCvd) prevMinCvd = _cvdClose[b]; if (_cvdClose[b] > prevMaxCvd) prevMaxCvd = _cvdClose[b];
            }

            if (highTotalVol && Low[0] <= prevMinPx + TickSize * 4 && lowPct >= AbsorptionClusterPct
                && ((_cvdClose[0] > prevMinCvd) || (barDelta >= -15 && _cvdClose[0] >= _cvdClose[1] - 25))
                && Close[0] >= Low[0] + (High[0] - Low[0]) * 0.28)
            {
                _earlyAbsDir = 1; _earlyAbsPrice = maxLowerPx; _earlyAbsDecayBars = 4; _earlyAbsSeries[0] = 1;
                _earlyAbsText = $"EARLY ABS ▲ @ {maxLowerPx:0.00} (CVD Stall)";
                AddChartMarker(CurrentBar, Low[0], true, MarkerKind.EarlyAbsorption, null, false);
                SpawnPersistentZone(CurrentBar, maxLowerPx + TickSize * 6, Low[0], true, false, "ABS-B");
                return;
            }

            if (highTotalVol && High[0] >= prevMaxPx - TickSize * 4 && hiPct >= AbsorptionClusterPct
                && ((_cvdClose[0] < prevMaxCvd) || (barDelta <= 15 && _cvdClose[0] <= _cvdClose[1] + 25))
                && Close[0] <= High[0] - (High[0] - Low[0]) * 0.28)
            {
                _earlyAbsDir = -1; _earlyAbsPrice = maxUpperPx; _earlyAbsDecayBars = 4; _earlyAbsSeries[0] = -1;
                _earlyAbsText = $"EARLY ABS ▼ @ {maxUpperPx:0.00} (CVD Stall)";
                AddChartMarker(CurrentBar, High[0], false, MarkerKind.EarlyAbsorption, null, false);
                SpawnPersistentZone(CurrentBar, High[0], maxUpperPx - TickSize * 6, false, false, "ABS-S");
            }
        }

        private void ArchiveVirginPoc(int startBar, int endBar, double pocPrice)
        {
            lock (_visualLock)
            {
                _pocHistory.Add(new HistoricalPocLine { StartBarIdx = startBar, EndBarIdx = endBar, Price = pocPrice, IsVirgin = true });
                if (_pocHistory.Count > 24) _pocHistory.RemoveAt(0);
            }
        }

        private void SpawnPersistentZone(int barIdx, double top, double bottom, bool isBull, bool isIceberg, string label)
        {
            double hi = Math.Max(top, bottom), lo = Math.Min(top, bottom);
            if (hi - lo < TickSize * 4) hi = lo + TickSize * 4;

            lock (_visualLock)
            {
                for (int i = _saturationZones.Count - 1; i >= 0; i--)
                {
                    var z = _saturationZones[i];
                    if (!z.IsFilled && z.IsBull == isBull && Math.Abs(((z.TopPrice + z.BottomPrice) * 0.5) - ((hi + lo) * 0.5)) <= TickSize * 12)
                    { z.TopPrice = Math.Max(z.TopPrice, hi); z.BottomPrice = Math.Min(z.BottomPrice, lo); z.EndBarIdx = barIdx; return; }
                }

                _saturationZones.Add(new PersistentZone
                {
                    StartBarIdx = barIdx, EndBarIdx = barIdx, TopPrice = hi, BottomPrice = lo,
                    IsBull = isBull, IsIceberg = isIceberg, LastReactionBarIdx = barIdx, BaseLabel = label
                });
            }
        }

        private void AddChartMarker(int barIdx, double price, bool isBull, MarkerKind kind, string customTag, bool isStar)
        {
            lock (_visualLock)
            {
                if (_chartMarkers.Count > 0)
                {
                    var last = _chartMarkers[_chartMarkers.Count - 1];
                    if (last.BarIdx == barIdx && last.Kind == kind && Math.Abs(last.Price - price) <= TickSize * 4) return;
                }
                var marker = new ChartMarker { BarIdx = Math.Max(0, barIdx), Price = price, IsBull = isBull,
                    IsStar = isStar, Kind = kind, CustomTag = customTag };
                _chartMarkers.Add(marker);
                if (SaveReviewJournal) _markerJournal.Add((_lastMarketTime, marker));
                if (_wireAuditQueue != null)
                    QueueWire(new WireAuditRow
                    {
                        Kind = "Marker", MarketTime = _lastMarketTime, Bar = marker.BarIdx, Price = marker.Price,
                        Side = marker.IsBull ? "Bull" : "Bear", Operation = marker.Kind.ToString(),
                        Text = marker.CustomTag, Detail = marker.IsStar ? "Star" : null
                    });
            }
        }

        private void UpdateInitialBalance()
        {
            int barTime = ToTime(Time[0]);
            if (!_ibActive && !_ibCompleted) { if (barTime >= NyOpenTimeHHmmss) { _ibActive = true; _ibStartTime = Time[0]; _ibHigh = High[0]; _ibLow = Low[0]; } }
            else if (_ibActive && !_ibCompleted)
            {
                if ((Time[0] - _ibStartTime).TotalMinutes <= 60) { if (High[0] > _ibHigh) _ibHigh = High[0]; if (Low[0] < _ibLow) _ibLow = Low[0]; }
                else { _ibCompleted = true; _ibActive = false; }
            }
        }

        private void ComputeProfileAndTpo()
        {
            if (_volProfile.Count == 0) return;
            var sortedKeys = _volProfile.Keys.OrderBy(k => k).ToList();
            long totalVol = 0, maxVol = -1, pocKey = sortedKeys[0]; int pocIdx = 0;

            for (int i = 0; i < sortedKeys.Count; i++)
            {
                long k = sortedKeys[i], v = _volProfile[k]; totalVol += v;
                if (v > maxVol) { maxVol = v; pocKey = k; pocIdx = i; }
            }
            _sessionPoc = FromTickKey(pocKey);

            double targetVaVol = totalVol * (ValueAreaPercent / 100.0);
            long accumVol = maxVol; int lowIdx = pocIdx, highIdx = pocIdx;
            while (accumVol < targetVaVol && (lowIdx > 0 || highIdx < sortedKeys.Count - 1))
            {
                long dn = (lowIdx > 0 ? _volProfile[sortedKeys[lowIdx - 1]] : 0) + (lowIdx > 1 ? _volProfile[sortedKeys[lowIdx - 2]] : 0);
                long up = (highIdx < sortedKeys.Count - 1 ? _volProfile[sortedKeys[highIdx + 1]] : 0) + (highIdx < sortedKeys.Count - 2 ? _volProfile[sortedKeys[highIdx + 2]] : 0);
                if (up >= dn && highIdx < sortedKeys.Count - 1) accumVol += _volProfile[sortedKeys[++highIdx]];
                else if (lowIdx > 0)                            accumVol += _volProfile[sortedKeys[--lowIdx]];
                else break;
            }
            _sessionVal = FromTickKey(sortedKeys[lowIdx]); _sessionVah = FromTickKey(sortedKeys[highIdx]);

            if (Close[0] > _sessionVah)      { _barsAcceptedAboveVah++; _barsWasAboveVah = _barsAcceptedAboveVah; _barsAcceptedBelowVal = 0; }
            else if (Close[0] < _sessionVal) { _barsAcceptedBelowVal++; _barsWasBelowVal = _barsAcceptedBelowVal; _barsAcceptedAboveVah = 0; }
            else { _barsAcceptedAboveVah = 0; _barsAcceptedBelowVal = 0; if (_barsWasAboveVah > 0) _barsWasAboveVah--; if (_barsWasBelowVal > 0) _barsWasBelowVal--; }

            if (_tpoProfile.Count >= 6)
            {
                var tpoKeys = _tpoProfile.Keys.OrderBy(k => k).ToList();
                long lk = tpoKeys[0], hk = tpoKeys[tpoKeys.Count - 1];
                int hiT = Math.Max(_tpoProfile[hk].Count, tpoKeys.Count > 1 ? _tpoProfile[tpoKeys[tpoKeys.Count - 2]].Count : 0);
                int loT = Math.Max(_tpoProfile[lk].Count, tpoKeys.Count > 1 ? _tpoProfile[tpoKeys[1]].Count : 0);
                _poorHigh = hiT >= 2 ? FromTickKey(hk) : 0; _poorLow = loT >= 2 ? FromTickKey(lk) : 0;

                double pocRel = (_sessionPoc - _sessionLow) / Math.Max(TickSize, _sessionHigh - _sessionLow);
                _profileShape = pocRel >= 0.65 ? "P-SHAPE" : (pocRel <= 0.35 ? "b-SHAPE" : "D-SHAPE");
            }
        }

        private void UpdateVolatilityGexProxy()
        {
            double avgSec = _sessionBarCount > 5 ? (_sessionSecSum / _sessionBarCount) : 25.0;
            bool fastTape = (_recentBarSecs.Count > 0 ? _recentBarSecs.Average() : avgSec) < (avgSec * 0.70);
            double ibR = (_ibHigh > _ibLow) ? (_ibHigh - _ibLow) : 0;
            bool ibStr = ibR > TickSize * 8 && ((_sessionHigh - _sessionLow) / ibR) >= 1.45;
            double zGex = _priorPoc > 0 ? ((_vwapVal + _priorPoc) * 0.5) : _vwapVal;
            _isPositiveGex = !(fastTape && (ibStr || Close[0] < zGex));
        }

        private void UpdateCvdFreightTrain()
        {
            if (CurrentBar < 20) { _cvdFreightTrainState = 0; return; }
            double maxP = double.MinValue, minP = double.MaxValue;
            for (int b = 1; b <= 20; b++) { if (_cvdClose[b] > maxP) maxP = _cvdClose[b]; if (_cvdClose[b] < minP) minP = _cvdClose[b]; }
            double surge = _cvdClose[0] - _cvdClose[Math.Min(10, CurrentBar)];
            _cvdFreightTrainState = (_cvdClose[0] > maxP && surge >= CvdFreightTrainSurge) ? 1 : ((_cvdClose[0] < minP && surge <= -CvdFreightTrainSurge) ? -1 : 0);
        }

        private void UpdateMicroBalanceDetector()
        {
            if (CurrentBar < MicroBalanceLookback) { _isMicroBalance = false; return; }
            if (Math.Abs(_consecBosCount) >= 2 && _cvdFreightTrainState != 0) { _isMicroBalance = false; return; }

            double bH = double.MinValue, bL = double.MaxValue;
            for (int i = 0; i < MicroBalanceLookback; i++) { if (High[i] > bH) bH = High[i]; if (Low[i] < bL) bL = Low[i]; }
            bool tightBox = (bH - bL) <= MicroBalanceMaxPts;
            double cvdChg = _cvdClose[0] - _cvdClose[MicroBalanceLookback - 1];

            _isMicroBalance = (tightBox && _barsSinceSessionHigh >= 4 && _barsSinceSessionLow >= 4 && _cvdFreightTrainState == 0)
                              || (_barsAcceptedBelowVal >= 3 && _barsSinceSessionLow >= 5 && (tightBox || cvdChg > 0))
                              || (_barsAcceptedAboveVah >= 3 && _barsSinceSessionHigh >= 5 && (tightBox || cvdChg < 0));
        }

        private void DetectSwingPivots()
        {
            int s = SwingStrength; double pH = High[s], pL = Low[s]; bool isH = true, isL = true;
            for (int i = 0; i <= s * 2; i++) { if (i == s) continue; if (High[i] > pH) isH = false; if (Low[i] < pL) isL = false; if (!isH && !isL) break; }
            if (isH) { _swingHighs.Add(new SwingPoint { BarIdx = CurrentBar - s, Price = pH }); if (_swingHighs.Count > 15) _swingHighs.RemoveAt(0); }
            if (isL) { _swingLows.Add(new SwingPoint  { BarIdx = CurrentBar - s, Price = pL }); if (_swingLows.Count  > 15) _swingLows.RemoveAt(0);  }
        }

        private void EvaluateOrderFlowStructure(long barDelta, double barTotalVol, double barPocPrice, bool hasBullStack, bool hasBearStack, long askAtHigh, long bidAtLow)
        {
            double deltaPct = (Math.Abs(barDelta) / Math.Max(1.0, barTotalVol)) * 100.0;
            double midBar   = (High[0] + Low[0]) * 0.5;

            SwingPoint lastHigh = _swingHighs.LastOrDefault(x => !x.Broken);
            if (lastHigh != null && High[0] > lastHigh.Price)
            {
                if (Close[0] > lastHigh.Price && barDelta >= MinBosDelta && deltaPct >= 12.0 && (hasBullStack || barPocPrice >= midBar))
                {
                    lastHigh.Broken = true; bool isChoch = (_structureTrend == -1);
                    _structureTrend = 1; _consecBosCount = _consecBosCount > 0 ? (_consecBosCount + 1) : 1;
                    _lastStructureEvent = isChoch ? 2 : 1; _structureSeries[0] = _lastStructureEvent; _lastStructureTag = isChoch ? "CHoCH UP" : "BOS UP";
                    AddChartMarker(CurrentBar, High[0], true, isChoch ? MarkerKind.Choch : MarkerKind.Bos, null, false);
                    SpawnImpulse50RetestZone(true, !isChoch);
                    return;
                }
                else if (Close[0] <= lastHigh.Price && (barDelta <= 0 || askAtHigh <= 5 || Close[0] < Open[0]))
                {
                    lastHigh.Broken = true; _lastStructureEvent = -3; _structureSeries[0] = -3; _lastStructureTag = "BEAR SWEEP";
                    AddChartMarker(CurrentBar, High[0], false, MarkerKind.Sweep, null, false);
                    return;
                }
            }

            SwingPoint lastLow = _swingLows.LastOrDefault(x => !x.Broken);
            if (lastLow != null && Low[0] < lastLow.Price)
            {
                if (Close[0] < lastLow.Price && barDelta <= -MinBosDelta && deltaPct >= 12.0 && (hasBearStack || barPocPrice <= midBar))
                {
                    lastLow.Broken = true; bool isChoch = (_structureTrend == 1);
                    _structureTrend = -1; _consecBosCount = _consecBosCount < 0 ? (_consecBosCount - 1) : -1;
                    _lastStructureEvent = isChoch ? -2 : -1; _structureSeries[0] = _lastStructureEvent; _lastStructureTag = isChoch ? "CHoCH DN" : "BOS DN";
                    AddChartMarker(CurrentBar, Low[0], false, isChoch ? MarkerKind.Choch : MarkerKind.Bos, null, false);
                    SpawnImpulse50RetestZone(false, !isChoch);
                    return;
                }
                else if (Close[0] >= lastLow.Price && (barDelta >= 0 || bidAtLow <= 5 || Close[0] > Open[0]))
                {
                    lastLow.Broken = true; _lastStructureEvent = 3; _structureSeries[0] = 3; _lastStructureTag = "BULL SWEEP";
                    AddChartMarker(CurrentBar, Low[0], true, MarkerKind.Sweep, null, false);
                }
            }
        }
        #endregion

        #region ATAS Full Market Depth, Adaptive Walls & Context Bus Publisher
        private void AnalyzeDeepL2AndPublish()
        {
            lock (_depthAnalysisLock)
                AnalyzeDepthBook();
        }

        private void AnalyzeDepthBook()
        {
            List<DomRow> bidsCopy, asksCopy;
            double refPrice;
            DateTime mktTime, bidDepthTime, askDepthTime;
            long evCount;

            lock (_bookLock)
            {
                _bookDirty = false; evCount = _depthEventCount;
                bidsCopy = _liveBids.Where(r => r.Price > 0 && r.Volume > 0).Select(r => new DomRow { Price = r.Price, Volume = r.Volume }).ToList();
                asksCopy = _liveAsks.Where(r => r.Price > 0 && r.Volume > 0).Select(r => new DomRow { Price = r.Price, Volume = r.Volume }).ToList();
                refPrice = _lastPrice;
                mktTime = _lastMarketTime;
                bidDepthTime = _lastBidDepthTime;
                askDepthTime = _lastAskDepthTime;
            }

            if (bidsCopy.Count == 0 || asksCopy.Count == 0 || bidsCopy.Max(r => r.Price) >= asksCopy.Min(r => r.Price)
                || !ContextBrainSnapshot.IsDepthRecent(mktTime, bidDepthTime, askDepthTime))
            {
                PublishUnavailableDepth(mktTime, bidDepthTime, askDepthTime, evCount);
                return;
            }

            if (refPrice <= 0)
                refPrice = (bidsCopy.Max(r => r.Price) + asksCopy.Min(r => r.Price)) * 0.5;

            double maxDist = MaxL2ScanTicks * TickSize, domDist = (UseDatabentoReplay ? Math.Min(MaxL2ScanTicks, 1000) : HeatmapRangeTicks) * TickSize;
            long totalBidVol = 0, totalAskVol = 0, nearBidRaw = 0, nearAskRaw = 0;
            int validBidLvls = 0, validAskLvls = 0, maxSpanTicks = 0;
            double nearBidW = 0, nearAskW = 0, midBidW = 0, midAskW = 0, deepBidW = 0, deepAskW = 0;
            var rawDomList = new List<Tuple<double, long, bool>>(320);

            foreach (var r in bidsCopy)
            {
                double dist = refPrice - r.Price; if (dist < -TickSize * 2 || dist > maxDist) continue;
                int dt = Math.Max(1, (int)Math.Round(Math.Abs(dist) / TickSize)); if (dt > maxSpanTicks) maxSpanTicks = dt;
                totalBidVol += r.Volume; validBidLvls++;
                if (dist <= domDist) rawDomList.Add(Tuple.Create(r.Price, r.Volume, true));
                if (dt <= 40) { nearBidRaw += r.Volume; nearBidW += r.Volume / (1.0 + dt * 0.08); }
                else if (dt <= 250) midBidW += r.Volume / (1.0 + dt * 0.015);
                else deepBidW += r.Volume / (1.0 + dt * 0.005);
            }

            foreach (var r in asksCopy)
            {
                double dist = r.Price - refPrice; if (dist < -TickSize * 2 || dist > maxDist) continue;
                int dt = Math.Max(1, (int)Math.Round(Math.Abs(dist) / TickSize)); if (dt > maxSpanTicks) maxSpanTicks = dt;
                totalAskVol += r.Volume; validAskLvls++;
                if (dist <= domDist) rawDomList.Add(Tuple.Create(r.Price, r.Volume, false));
                if (dt <= 40) { nearAskRaw += r.Volume; nearAskW += r.Volume / (1.0 + dt * 0.08); }
                else if (dt <= 250) midAskW += r.Volume / (1.0 + dt * 0.015);
                else deepAskW += r.Volume / (1.0 + dt * 0.005);
            }

            if (validBidLvls == 0 || validAskLvls == 0)
            {
                PublishUnavailableDepth(mktTime, bidDepthTime, askDepthTime, evCount);
                return;
            }

            double bidWallMin = Math.Max(AdaptiveWallFloor, (double)totalBidVol / validBidLvls * AdaptiveWallMultiplier);
            double askWallMin = Math.Max(AdaptiveWallFloor, (double)totalAskVol / validAskLvls * AdaptiveWallMultiplier);
            var bidWalls = new List<Tuple<double, long>>(); var askWalls = new List<Tuple<double, long>>();
            var pullMarkers = new List<ChartMarker>();

            lock (_bookLock)
            {
                foreach (var kvp in _wallMemory) kvp.Value.IsInLiveBook = false;

                if (_lastDeltaWindowTime == DateTime.MinValue || (mktTime - _lastDeltaWindowTime).TotalSeconds >= 1.2)
                {
                    if (_prevNearBidVol > 0) _nearBidFlowDelta = nearBidRaw - _prevNearBidVol;
                    if (_prevNearAskVol > 0) _nearAskFlowDelta = nearAskRaw - _prevNearAskVol;
                    _prevNearBidVol = nearBidRaw; _prevNearAskVol = nearAskRaw; _lastDeltaWindowTime = mktTime;
                }

                foreach (var r in bidsCopy) if ((refPrice - r.Price) <= maxDist) TrackWall((long)Math.Round(r.Price / TickSize), r.Price, true, r.Volume, (refPrice - r.Price) <= TickSize * 12 ? 1.0 : bidWallMin, mktTime, refPrice, pullMarkers);
                foreach (var r in asksCopy) if ((r.Price - refPrice) <= maxDist) TrackWall(-(long)Math.Round(r.Price / TickSize), r.Price, false, r.Volume, (r.Price - refPrice) <= TickSize * 12 ? 1.0 : askWallMin, mktTime, refPrice, pullMarkers);

                double liveMinBid = bidsCopy.Min(r => r.Price), liveMaxAsk = asksCopy.Max(r => r.Price);
                var toRemove = new List<long>();

                foreach (var kvp in _wallMemory)
                {
                    TrackedWall w = kvp.Value;
                    double dist   = w.IsBid ? (refPrice - w.Price) : (w.Price - refPrice);
                    bool crossed  = w.IsBid ? (refPrice < w.Price - TickSize * 2) : (refPrice > w.Price + TickSize * 2);

                    if (crossed || dist > maxDist * 1.1 || (mktTime - w.LastSeenTime).TotalMinutes > 15.0) { toRemove.Add(kvp.Key); continue; }

                    bool inWin = w.IsBid ? (w.Price >= liveMinBid && w.Price <= refPrice) : (w.Price <= liveMaxAsk && w.Price >= refPrice);
                    if (!w.IsInLiveBook && inWin)
                    {
                        long traded = 0; _recentTradedByTick.TryGetValue(w.TickKey, out traded);
                        if (!UseDatabentoReplay && w.PeakSize >= AdaptiveWallFloor * 1.6 && dist <= TickSize * 80 && traded < w.PeakSize * 0.35)
                        {
                            TriggerL2OrderEvent(w.IsBid ? L2OrderFlowEventType.BidSpoofPull : L2OrderFlowEventType.AskSpoofPull, w.Price,
                                w.IsBid ? $"SPOOF PULL  •  Bid {w.PeakSize} vanished @ {w.Price:0.00} (Bear Void)" : $"SPOOF PULL  •  Ask {w.PeakSize} vanished @ {w.Price:0.00} (Bull Void)", mktTime);
                            pullMarkers.Add(new ChartMarker { BarIdx = _currentBarIdx, Price = w.Price, IsBull = !w.IsBid, Kind = MarkerKind.HeatmapWallPull, CustomTag = "✕" });
                        }
                        toRemove.Add(kvp.Key); continue;
                    }

                    if (!w.IsInLiveBook || w.CurrentSize < AdaptiveWallFloor) continue;
                    if (w.IsBid) bidWalls.Add(Tuple.Create(w.Price, w.CurrentSize));
                    else         askWalls.Add(Tuple.Create(w.Price, w.CurrentSize));
                }

                for (int i = 0; i < toRemove.Count; i++) _wallMemory.Remove(toRemove[i]);
                if (_recentTradedByTick.Count > 2500) _recentTradedByTick.Clear();
                if (_activeL2EventType != L2OrderFlowEventType.None && mktTime > _l2EventExpiry) { _activeL2EventType = L2OrderFlowEventType.None; _activeL2EventPrice = 0; _activeL2EventText = string.Empty; }
                PruneAlgoWaves(mktTime);
            }

            for (int i = 0; i < pullMarkers.Count; i++)
                AddChartMarker(pullMarkers[i].BarIdx, pullMarkers[i].Price, pullMarkers[i].IsBull, pullMarkers[i].Kind, pullMarkers[i].CustomTag, false);

            var scalpAskTgt = askWalls.Where(w => (w.Item1 - refPrice) >= MinScalpTargetPts && (w.Item1 - refPrice) <= MaxScalpTargetPts).OrderByDescending(w => w.Item2).FirstOrDefault();
            var scalpBidTgt = bidWalls.Where(w => (refPrice - w.Item1) >= MinScalpTargetPts && (refPrice - w.Item1) <= MaxScalpTargetPts).OrderByDescending(w => w.Item2).FirstOrDefault();

            if (rawDomList.Count > 0)
            {
                var sVols = rawDomList.Select(x => x.Item2).OrderBy(v => v).ToList();
                double domCap = Math.Max(AdaptiveWallFloor * 1.5, sVols[Math.Min(sVols.Count - 1, (int)(sVols.Count * 0.95))]);
                var ladderOut = new List<DomLadderVisual>(rawDomList.Count);

                foreach (var it in rawDomList)
                {
                    bool pri = (scalpAskTgt != null && !it.Item3 && Math.Abs(it.Item1 - scalpAskTgt.Item1) < TickSize * 0.5)
                            || (scalpBidTgt != null &&  it.Item3 && Math.Abs(it.Item1 - scalpBidTgt.Item1) < TickSize * 0.5);
                    ladderOut.Add(new DomLadderVisual
                    {
                        Price = it.Item1, Size = it.Item2, IsBid = it.Item3,
                        NormWidth = (float)Math.Min(1.0, Math.Pow(it.Item2 / domCap, 0.78)),
                        IsMajorWall = it.Item2 >= AdaptiveWallFloor, IsPrimaryTarget = pri
                    });
                }
                _atasDomLadder = ladderOut;
            }
            else
            {
                _atasDomLadder = new List<DomLadderVisual>();
            }

            double nearImb  = (nearBidW + nearAskW) > 0 ? (nearBidW / (nearBidW + nearAskW)) : 0.5;
            double midImb   = (midBidW  + midAskW)  > 0 ? (midBidW  / (midBidW  + midAskW))  : 0.5;
            double deepImb  = (deepBidW + deepAskW) > 0 ? (deepBidW / (deepBidW + deepAskW)) : 0.5;
            double baseBull = (nearImb * 0.52) + (midImb * 0.33) + (deepImb * 0.15);

            double flowShift = (_nearBidFlowDelta > 15 && _nearAskFlowDelta <= 0) ? 0.07 :
                               (_nearAskFlowDelta > 15 && _nearBidFlowDelta <= 0) ? -0.07 :
                               (_nearBidFlowDelta < -20 && _nearAskFlowDelta >= 0) ? -0.05 :
                               (_nearAskFlowDelta < -20 && _nearBidFlowDelta >= 0) ? 0.05 : 0.0;

            double evShift = (_activeL2EventType == L2OrderFlowEventType.BuyIceberg || _activeL2EventType == L2OrderFlowEventType.AggressiveBuySweep || _activeL2EventType == L2OrderFlowEventType.AskSpoofPull || _activeL2EventType == L2OrderFlowEventType.BuyStopRun) ? 0.09 :
                             (_activeL2EventType == L2OrderFlowEventType.SellIceberg || _activeL2EventType == L2OrderFlowEventType.AggressiveSellSweep || _activeL2EventType == L2OrderFlowEventType.BidSpoofPull || _activeL2EventType == L2OrderFlowEventType.SellStopRun) ? -0.09 : 0.0;

            double bullProb = Math.Max(15.0, Math.Min(85.0, (baseBull + flowShift + evShift) * 100.0));
            var defBid = bidWalls.Where(w => w.Item1 <= refPrice && (refPrice - w.Item1) <= 25.0).OrderByDescending(w => w.Item2).FirstOrDefault();
            var defAsk = askWalls.Where(w => w.Item1 >= refPrice && (w.Item1 - refPrice) <= 25.0).OrderByDescending(w => w.Item2).FirstOrDefault();

            ContextBrainSnapshot cur = _snapshot;
            var updated = new ContextBrainSnapshot
            {
                UpdatedUtc = DateTime.UtcNow, MarketTime = mktTime, LastPrice = refPrice,
                Regime = cur.Regime, AllowedDirection = cur.AllowedDirection, RecommendedProfile = cur.RecommendedProfile,
                RegimeLabel = cur.RegimeLabel, ActionBadge = cur.ActionBadge, ActionDetail = cur.ActionDetail,
				ProfileShape = cur.ProfileShape, LastStructureTag = cur.LastStructureTag, StructureTrend = cur.StructureTrend,
                CvdFreightTrain = cur.CvdFreightTrain, IsPositiveGex = cur.IsPositiveGex, IsMicroBalance = cur.IsMicroBalance,
                EarlyAbsorptionDir = cur.EarlyAbsorptionDir, EarlyAbsorptionPx = cur.EarlyAbsorptionPx, EarlyAbsorptionText = cur.EarlyAbsorptionText,
                ActiveRetestDir = cur.ActiveRetestDir, ActiveRetestMidPx = cur.ActiveRetestMidPx, ActiveRetestTapped = cur.ActiveRetestTapped,
                LastZoneReactionDir = cur.LastZoneReactionDir, LastZoneReactionPx = cur.LastZoneReactionPx, LastZoneReactionStar = cur.LastZoneReactionStar,
                ActiveSetupBanner = cur.ActiveSetupBanner,
                AlgoPressureDir = _algoPressureDir, AlgoWaveCount = _algoWaveCount, AlgoRadarText = _algoRadarText,
                SessionPoc = cur.SessionPoc, SessionVah = cur.SessionVah, SessionVal = cur.SessionVal,
                PriorPoc = cur.PriorPoc, PriorVah = cur.PriorVah, PriorVal = cur.PriorVal, VwapValue = cur.VwapValue, PoorHigh = cur.PoorHigh, PoorLow = cur.PoorLow,
                HasLiveL2 = true, DepthEventsSeen = evCount, LiveBidLevels = validBidLvls, LiveAskLevels = validAskLvls, MaxDepthSpanTicks = maxSpanTicks,
                BidDepthTime = bidDepthTime, AskDepthTime = askDepthTime,
                BullProbPct = bullProb, BearProbPct = 100.0 - bullProb, NearBidContracts = nearBidRaw, NearAskContracts = nearAskRaw,
                LastL2EventType = _activeL2EventType, LastL2EventPrice = _activeL2EventPrice, LastL2EventText = _activeL2EventText,
                RealisticUpTarget = scalpAskTgt != null ? scalpAskTgt.Item1 : ResolveFallbackTarget(true, refPrice),
                RealisticUpTargetSize = scalpAskTgt != null ? scalpAskTgt.Item2 : 0,
                RealisticUpTargetLabel = scalpAskTgt != null ? $"L2 ({scalpAskTgt.Item2})" : ResolveFallbackLabel(true, refPrice),
                RealisticDownTarget = scalpBidTgt != null ? scalpBidTgt.Item1 : ResolveFallbackTarget(false, refPrice),
                RealisticDownTargetSize = scalpBidTgt != null ? scalpBidTgt.Item2 : 0,
                RealisticDownTargetLabel = scalpBidTgt != null ? $"L2 ({scalpBidTgt.Item2})" : ResolveFallbackLabel(false, refPrice),
                DefendingBidWall = defBid != null ? defBid.Item1 : 0, DefendingBidWallSize = defBid != null ? defBid.Item2 : 0,
                DefendingAskWall = defAsk != null ? defAsk.Item1 : 0, DefendingAskWallSize = defAsk != null ? defAsk.Item2 : 0
            };

            _snapshot = updated;
            if (SaveReviewJournal && FullRawMarketJournal) _snapshotJournal.Enqueue((_currentBarIdx, "Depth publication", updated));
            if (Instrument != null) OrderFlowContextBus.Publish(Instrument.FullName, updated);
        }

        private void PublishUnavailableDepth(DateTime marketTime, DateTime bidDepthTime, DateTime askDepthTime, long depthEvents)
        {
            if (!_snapshot.HasLiveL2) return;

            _atasDomLadder = new List<DomLadderVisual>();
            var snapshot = _snapshot.WithoutDepth();
            snapshot.UpdatedUtc = DateTime.UtcNow;
            snapshot.MarketTime = marketTime;
            snapshot.BidDepthTime = bidDepthTime;
            snapshot.AskDepthTime = askDepthTime;
            snapshot.DepthEventsSeen = depthEvents;
            _snapshot = snapshot;
            if (SaveReviewJournal && FullRawMarketJournal) _snapshotJournal.Enqueue((_currentBarIdx, "Depth unavailable", snapshot));
            if (Instrument != null) OrderFlowContextBus.Publish(Instrument.FullName, snapshot);
        }

        private void SynthesizeAndPublishSnapshot(double price, DateTime mktTime)
        {
            double ibR = (_ibHigh > _ibLow) ? (_ibHigh - _ibLow) : 0;
            bool impUp = (_consecBosCount >= 2 && _cvdFreightTrainState == 1)  || (_consecBosCount >= 3 && price > _sessionPoc);
            bool impDn = (_consecBosCount <= -2 && _cvdFreightTrainState == -1) || (_consecBosCount <= -3 && price < _sessionPoc);
            bool accUp = ((_barsAcceptedAboveVah >= 3 || (_ibCompleted && price > _ibHigh + ibR * 0.35)) && !_isMicroBalance) || impUp;
            bool accDn = ((_barsAcceptedBelowVal >= 3 || (_ibCompleted && price < _ibLow  - ibR * 0.35)) && !_isMicroBalance) || impDn;
            bool failDn = (_barsWasAboveVah >= 1 && price < _sessionVah && (_lastStructureEvent == -3 || _lastStructureEvent == -2)) || (_priorVah > 0 && High[0] > _priorVah && price < _priorVah && Close[0] < Open[0]);
            bool failUp = (_barsWasBelowVal >= 1 && price > _sessionVal && (_lastStructureEvent == 3  || _lastStructureEvent == 2))  || (_priorVal > 0 && Low[0]  < _priorVal && price > _priorVal && Close[0] > Open[0]);

            int retestDir = 0; double retestMid = 0; bool retestTapped = false;
            lock (_visualLock)
            {
                var ar = _retest50Zones.LastOrDefault(r => !r.IsFrozen && !r.IsInvalidated);
                if (ar != null) { retestDir = ar.IsBull ? 1 : -1; retestMid = ar.Mid50Price; retestTapped = ar.IsTapped; }
            }

            ContextBrainRegime regime; int regCode, allowDir, recProf; string regLabel, actBadge, actDetail;
            if (_lastZoneRxnDir == 1)       { regime = ContextBrainRegime.FailedAuctionUp;   regCode = 3;  allowDir = 1;  recProf = 2; regLabel = _lastZoneRxnStar ? "★ ZONE REACTION ▲" : "ZONE REACTION ▲"; actBadge = "ZONE LONG";   actDetail = $"Abs Zone Bounce @ {_lastZoneRxnPx:0.00}"; }
            else if (_lastZoneRxnDir == -1) { regime = ContextBrainRegime.FailedAuctionDown; regCode = -3; allowDir = -1; recProf = 2; regLabel = _lastZoneRxnStar ? "★ ZONE REACTION ▼" : "ZONE REACTION ▼"; actBadge = "ZONE SHORT";  actDetail = $"Abs Zone Reject @ {_lastZoneRxnPx:0.00}"; }
            else if (_earlyAbsDir == 1)     { regime = ContextBrainRegime.FailedAuctionUp;   regCode = 3;  allowDir = 1;  recProf = 2; regLabel = "EARLY ABSORPTION ▲"; actBadge = "EARLY LONG";  actDetail = $"CVD Halt @ {_earlyAbsPrice:0.00}  •  Override"; }
            else if (_earlyAbsDir == -1)    { regime = ContextBrainRegime.FailedAuctionDown; regCode = -3; allowDir = -1; recProf = 2; regLabel = "EARLY ABSORPTION ▼"; actBadge = "EARLY SHORT"; actDetail = $"CVD Halt @ {_earlyAbsPrice:0.00}  •  Override"; }
            else if (failDn)                { regime = ContextBrainRegime.FailedAuctionDown; regCode = -3; allowDir = -1; recProf = 2; regLabel = "FAILED AUCTION";     actBadge = "SHORT REV";   actDetail = "Target S-POC  •  Balanced"; }
            else if (failUp)                { regime = ContextBrainRegime.FailedAuctionUp;   regCode = 3;  allowDir = 1;  recProf = 2; regLabel = "FAILED AUCTION";     actBadge = "LONG REV";    actDetail = "Target S-POC  •  Balanced"; }
            else if ((accUp && (_structureTrend >= 0 || _cvdFreightTrainState == 1)) || (_cvdFreightTrainState == 1 && price > _vwapVal))
            { regime = ContextBrainRegime.TrendUp;   regCode = 2;  allowDir = 1;  recProf = 1; regLabel = "TREND UP";   actBadge = "LONG ONLY";  actDetail = retestDir == 1  ? $"Buy 50% Pullback @ {retestMid:0.00}"   : "SniperStrict  •  Buy Pullbacks"; }
            else if ((accDn && (_structureTrend <= 0 || _cvdFreightTrainState == -1)) || (_cvdFreightTrainState == -1 && price < _vwapVal))
            { regime = ContextBrainRegime.TrendDown; regCode = -2; allowDir = -1; recProf = 1; regLabel = "TREND DOWN"; actBadge = "SHORT ONLY"; actDetail = retestDir == -1 ? $"Short 50% Pullback @ {retestMid:0.00}" : "SniperStrict  •  Sell Pullbacks"; }
            else
            { regime = ContextBrainRegime.RangeRotation; regCode = 1; allowDir = 2; recProf = 2; regLabel = _isMicroBalance ? "RANGE / ROTATION" : "BALANCE"; actBadge = "BOTH SIDES"; actDetail = retestDir != 0 ? $"50% Retest Zone @ {retestMid:0.00}" : "Fade VAH/VAL & Walls  •  Balanced"; }

            _regimeSeries[0] = regCode; _allowedDirSeries[0] = allowDir;

            lock (_depthAnalysisLock)
            {
                ContextBrainSnapshot prev = _snapshot;
                if (prev.HasLiveL2 && !prev.IsDepthRecent(mktTime))
                {
                    PublishUnavailableDepth(mktTime, prev.BidDepthTime, prev.AskDepthTime, prev.DepthEventsSeen);
                    prev = _snapshot;
                }
                double upDistance = prev.RealisticUpTarget - price;
                double downDistance = price - prev.RealisticDownTarget;
                bool pUpOk = prev.HasLiveL2 && prev.RealisticUpTargetSize > 0 && upDistance >= MinScalpTargetPts && upDistance <= MaxScalpTargetPts;
                bool pDnOk = prev.HasLiveL2 && prev.RealisticDownTargetSize > 0 && downDistance >= MinScalpTargetPts && downDistance <= MaxScalpTargetPts;

                var snap = new ContextBrainSnapshot
                {
                    UpdatedUtc = DateTime.UtcNow, MarketTime = mktTime, LastPrice = price,
                    Regime = regime, AllowedDirection = allowDir, RecommendedProfile = recProf,
                    RegimeLabel = regLabel, ActionBadge = actBadge, ActionDetail = actDetail,
                    ProfileShape = _profileShape, LastStructureTag = _lastStructureTag, StructureTrend = _structureTrend,
                    CvdFreightTrain = _cvdFreightTrainState, IsPositiveGex = _isPositiveGex, IsMicroBalance = _isMicroBalance,
                    EarlyAbsorptionDir = _earlyAbsDir, EarlyAbsorptionPx = _earlyAbsPrice, EarlyAbsorptionText = _earlyAbsText,
                    ActiveRetestDir = retestDir, ActiveRetestMidPx = retestMid, ActiveRetestTapped = retestTapped,
                    LastZoneReactionDir = _lastZoneRxnDir, LastZoneReactionPx = _lastZoneRxnPx, LastZoneReactionStar = _lastZoneRxnStar,
                    ActiveSetupBanner = _activeSetupBanner,
                    AlgoPressureDir = prev.AlgoPressureDir, AlgoWaveCount = prev.AlgoWaveCount, AlgoRadarText = prev.AlgoRadarText,
                    SessionPoc = _sessionPoc, SessionVah = _sessionVah, SessionVal = _sessionVal,
                    PriorPoc = _priorPoc, PriorVah = _priorVah, PriorVal = _priorVal, VwapValue = _vwapVal, PoorHigh = _poorHigh, PoorLow = _poorLow,
                    HasLiveL2 = prev.HasLiveL2, DepthEventsSeen = prev.DepthEventsSeen, LiveBidLevels = prev.LiveBidLevels, LiveAskLevels = prev.LiveAskLevels, MaxDepthSpanTicks = prev.MaxDepthSpanTicks,
                    BidDepthTime = prev.BidDepthTime, AskDepthTime = prev.AskDepthTime,
                    BullProbPct = prev.BullProbPct, BearProbPct = prev.BearProbPct, NearBidContracts = prev.NearBidContracts, NearAskContracts = prev.NearAskContracts,
                    LastL2EventType = prev.LastL2EventType, LastL2EventPrice = prev.LastL2EventPrice, LastL2EventText = prev.LastL2EventText,
                    RealisticUpTarget = pUpOk ? prev.RealisticUpTarget : ResolveFallbackTarget(true, price),
                    RealisticUpTargetSize = pUpOk ? prev.RealisticUpTargetSize : 0,
                    RealisticUpTargetLabel = pUpOk ? prev.RealisticUpTargetLabel : ResolveFallbackLabel(true, price),
                    RealisticDownTarget = pDnOk ? prev.RealisticDownTarget : ResolveFallbackTarget(false, price),
                    RealisticDownTargetSize = pDnOk ? prev.RealisticDownTargetSize : 0,
                    RealisticDownTargetLabel = pDnOk ? prev.RealisticDownTargetLabel : ResolveFallbackLabel(false, price),
                    DefendingBidWall = prev.DefendingBidWall, DefendingBidWallSize = prev.DefendingBidWallSize,
                    DefendingAskWall = prev.DefendingAskWall, DefendingAskWallSize = prev.DefendingAskWallSize
                };

                _snapshot = snap;
                if (SaveReviewJournal) _snapshotJournal.Enqueue((_currentBarIdx, "Bar close", snap));
                if (Instrument != null) OrderFlowContextBus.Publish(Instrument.FullName, snap);
            }
        }

        private double ResolveFallbackTarget(bool isUp, double price)
        {
            if (isUp)
            {
                if (_poorHigh > price + MinScalpTargetPts && _poorHigh <= price + MaxScalpTargetPts) return _poorHigh;
                if (_sessionPoc > price + MinScalpTargetPts && _sessionPoc <= price + MaxScalpTargetPts) return _sessionPoc;
                if (_sessionVah > price + MinScalpTargetPts && _sessionVah <= price + MaxScalpTargetPts) return _sessionVah;
                var sh = _swingHighs.Where(s => !s.Broken && s.Price > price + MinScalpTargetPts && s.Price <= price + MaxScalpTargetPts).OrderBy(s => s.Price).FirstOrDefault();
                return sh != null ? sh.Price : 0;
            }
            if (_poorLow > 0 && price - _poorLow >= MinScalpTargetPts && price - _poorLow <= MaxScalpTargetPts) return _poorLow;
            if (_sessionPoc > 0 && price - _sessionPoc >= MinScalpTargetPts && price - _sessionPoc <= MaxScalpTargetPts) return _sessionPoc;
            if (_sessionVal > 0 && price - _sessionVal >= MinScalpTargetPts && price - _sessionVal <= MaxScalpTargetPts) return _sessionVal;
            var sl = _swingLows.Where(s => !s.Broken && price - s.Price >= MinScalpTargetPts && price - s.Price <= MaxScalpTargetPts).OrderByDescending(s => s.Price).FirstOrDefault();
            return sl != null ? sl.Price : 0;
        }

        private string ResolveFallbackLabel(bool isUp, double price)
        {
            if (isUp)
            {
                if (_poorHigh > price + MinScalpTargetPts && _poorHigh <= price + MaxScalpTargetPts) return "POOR-H";
                if (_sessionPoc > price + MinScalpTargetPts && _sessionPoc <= price + MaxScalpTargetPts) return "S-POC";
                if (_sessionVah > price + MinScalpTargetPts && _sessionVah <= price + MaxScalpTargetPts) return "S-VAH";
                return _swingHighs.Any(s => !s.Broken && s.Price > price + MinScalpTargetPts && s.Price <= price + MaxScalpTargetPts) ? "SWING-H" : "OPEN SKY";
            }
            if (_poorLow > 0 && price - _poorLow >= MinScalpTargetPts && price - _poorLow <= MaxScalpTargetPts) return "POOR-L";
            if (_sessionPoc > 0 && price - _sessionPoc >= MinScalpTargetPts && price - _sessionPoc <= MaxScalpTargetPts) return "S-POC";
            if (_sessionVal > 0 && price - _sessionVal >= MinScalpTargetPts && price - _sessionVal <= MaxScalpTargetPts) return "S-VAL";
            return _swingLows.Any(s => !s.Broken && price - s.Price >= MinScalpTargetPts && price - s.Price <= MaxScalpTargetPts) ? "SWING-L" : "OPEN DROP";
        }

        private void TrackWall(long memKey, double price, bool isBid, long vol, double threshold, DateTime mktTime, double refPrice, List<ChartMarker> pullMarkers)
        {
            long tk = Math.Abs(memKey); TrackedWall ex;
            if (_wallMemory.TryGetValue(memKey, out ex))
            {
                long drop = ex.CurrentSize - vol;
                if (ex.PeakSize >= AdaptiveWallFloor * 1.6 && drop >= ex.PeakSize * 0.65)
                {
                    long traded = 0; _recentTradedByTick.TryGetValue(tk, out traded);
                    if (Math.Abs(price - refPrice) <= TickSize * 80 && traded < drop * 0.35)
                    {
                        TriggerL2OrderEvent(isBid ? L2OrderFlowEventType.BidSpoofPull : L2OrderFlowEventType.AskSpoofPull, price,
                            isBid ? $"SPOOF PULL  •  Bid {ex.PeakSize} vanished @ {price:0.00} (Bear Void)" : $"SPOOF PULL  •  Ask {ex.PeakSize} vanished @ {price:0.00} (Bull Void)", mktTime);
                        pullMarkers.Add(new ChartMarker { BarIdx = _currentBarIdx, Price = price, IsBull = !isBid, Kind = MarkerKind.HeatmapWallPull, CustomTag = "✕" });
                    }
                }
                ex.CurrentSize = vol; ex.PeakSize = Math.Max(ex.PeakSize, vol); ex.LastSeenTime = mktTime; ex.IsInLiveBook = true;
            }
            else if (vol >= threshold)
            {
                _wallMemory[memKey] = new TrackedWall { TickKey = tk, Price = price, IsBid = isBid, CurrentSize = vol, PeakSize = vol, FirstSeenTime = mktTime, LastSeenTime = mktTime, IsInLiveBook = true };
            }
        }

        private long ToTickKey(double price) => TickSize > 0 ? (long)Math.Round(price / TickSize) : 0;
        private double FromTickKey(long key) => Instrument != null ? Instrument.MasterInstrument.RoundToTickSize(key * TickSize) : key * TickSize;
        private double RoundTick(double price) => Instrument != null ? Instrument.MasterInstrument.RoundToTickSize(price) : price;
        #endregion

        #region SharpDX Rendering (Live DOM, Zones, Profiles & HUD)
        protected override void OnRender(ChartControl chartControl, ChartScale chartScale)
        {
            var hideGraphics = SkipPlaybackGraphics;
            var overlayVisibility = hideGraphics ? Visibility.Collapsed : Visibility.Visible;
            if (_hudOverlay != null && _hudOverlay.Visibility != overlayVisibility)
                _hudOverlay.Visibility = overlayVisibility;
            if (_absorptionOverlay != null && _absorptionOverlay.Visibility != overlayVisibility)
                _absorptionOverlay.Visibility = overlayVisibility;
            if (hideGraphics) return;

            base.OnRender(chartControl, chartScale);
            if (Bars == null || chartControl == null || chartScale == null || RenderTarget == null) return;

            ContextBrainSnapshot snap = _snapshot;
            if (snap == null) return;


            using (var microFmt  = _microFont.ToDirectWriteTextFormat())
            using (var centerFmt = _badgeFont.ToDirectWriteTextFormat())
            using (var rightFmt  = _microFont.ToDirectWriteTextFormat())
            {
                centerFmt.TextAlignment = SharpDX.DirectWrite.TextAlignment.Center;
                centerFmt.ParagraphAlignment = SharpDX.DirectWrite.ParagraphAlignment.Center;
                rightFmt.TextAlignment = SharpDX.DirectWrite.TextAlignment.Trailing;
                rightFmt.ParagraphAlignment = SharpDX.DirectWrite.ParagraphAlignment.Center;

                float rightEdge  = (float)chartControl.CanvasRight;
                float domReserve = ShowAtasFullDom ? (AtasDomMaxWidthPx + 8f) : 44f;

                if (ShowLiveDepthShading && snap.HasLiveL2)
                    DrawLiveDepthShading(chartControl, chartScale, rightEdge - domReserve);

                if ((ShowSessionVolumeProfiles || ShowSessionDeltaProfile) && ChartBars != null && ChartBars.Count > 0)
                    DrawSessionVolumeProfiles(chartControl, chartScale, rightEdge - domReserve, microFmt);

                if (EnableMultiTfProfiles && ShowMultiTfProfiles && ChartBars != null && ChartBars.Count > 0)
                    DrawMultiTfVolumeProfiles(chartControl, chartScale, rightEdge - domReserve, microFmt);

                if (ChartBars != null && ChartBars.Count > 0)
                {
                    DrawAnalyticalLevels(chartControl, chartScale, microFmt);
                    DrawAtasHvn(chartControl, chartScale, rightEdge - domReserve, rightFmt);
                    if (ShowDeepEffortZones) DrawDeepEffortZones(chartControl, chartScale, rightEdge - domReserve);
                    if ((EnableTapeSpeed && ShowTapeSpeedMarkers) || ShowSessionPhaseMarkers)
                        DrawTapeGlowAndPhaseStarts(chartControl, chartScale, rightEdge - domReserve, microFmt);
                }

                if (ShowStopProfile && DisplayMode == ContextBrainDisplayMode.Analysis)
                    DrawStopProfileHistogram(chartControl, chartScale, microFmt);

                if (ShowPersistentZones && ChartBars != null && ChartBars.Count > 0)
                    DrawPersistentZones(chartControl, chartScale, rightEdge - domReserve, microFmt);

                if (ShowStackedImbalance && ChartBars != null && ChartBars.Count > 0)
                    DrawStackedImbalanceZones(chartControl, chartScale, rightEdge - domReserve);

                if (EnableAuto50Retest && ChartBars != null && ChartBars.Count > 0)
                    DrawRetest50Zones(chartControl, chartScale, rightEdge - domReserve, microFmt);

                if (ShowHistoricalLevels && ChartBars != null && ChartBars.Count > 0)
                    DrawHistoricalAndSessionLevels(chartControl, chartScale, snap, rightEdge - domReserve, centerFmt);

                if (ShowAtasFullDom)
                {
                    DrawAtasFullDomLadder(chartScale, rightEdge, rightFmt);
                    if (ShowDomChanges) DrawDomChanges(chartScale, rightEdge, rightFmt);
                }

                DrawVectorMarkersAndPills(chartControl, chartScale, centerFmt, microFmt);
                if (ShowAgreementSignal && ChartBars != null) DrawAgreementSignals(chartControl, chartScale, rightEdge - domReserve);
                UpdateAbsorptionOverlay(chartControl, chartScale, rightEdge - domReserve);
                if (ChartBars != null && _deepEfforts != null && (ShowDeepEffortSignals || DeepEffortShowEma20 || DeepEffortShowCvdDots))
                    DrawDeepEffortSignals(chartControl, chartScale, rightEdge - domReserve, centerFmt);

                DrawDirectionStrip(chartControl, centerFmt);
                DrawDirectionStripHover();

                if (ShowHud || VwapAnchor == ContextBrainVwapAnchor.Manual)
                    QueueHudOverlay(chartControl, snap);
                if (ShowHud && _hudRenderFault)
                    DrawHudFallback(chartControl, snap, microFmt, centerFmt);
            }
        }

        [Display(Name = "Show Brain Direction Strip", GroupName = "0. Chart Display", Order = 12)]
        public bool ShowBrainDirectionStrip { get; set; } = true;

        private static readonly string[] DirectionStripLabels = { "PRICE", "CVD", "TAPE", "DOM", "LIQ", "BRAIN", "NEXT" };
        private sealed class BrainStripBar
        {
            public DateTime Time;
            public double PreferredLevel;
            public int[] Directions;
            public string[] Notes;
        }

        private (RectangleF Rect, BrainStripBar Bar)[] directionStripHits = Array.Empty<(RectangleF, BrainStripBar)>();
        private ChartControl directionHoverChart;
        private System.Windows.Input.MouseEventHandler directionMouseHandler;
        private System.Windows.Point directionHoverPoint;
        private BrainStripBar directionHoverBar;
        private int directionHoverRow = -1;
        private bool directionHoverRequested;
        private const float DirectionStripRowHeight = 12;

        private const int EntryReasonWindow = 6;
        private (int Bar, double Price) longBreak, shortBreak, longAbsorption, shortAbsorption;

        private void EvaluateEntryReasons(BarReview review)
        {
            if (review == null) return;
            int bar = review.Bar;
            bool hasPrior = bar - review.SessionStart >= 3;
            if (!hasPrior)
            {
                longBreak = shortBreak = longAbsorption = shortAbsorption = (bar, double.NaN);
                return;
            }

            double priorLow = Math.Min(Low[1], Math.Min(Low[2], Low[3]));
            double priorHigh = Math.Max(High[1], Math.Max(High[2], High[3]));
            double cvdChange = review.CumulativeDelta - _cvdClose[3];
            (review.LongEntryReasons, review.LongEntryContext) = Read(1, ref longBreak, ref longAbsorption, out review.LongLinks);
            (review.ShortEntryReasons, review.ShortEntryContext) = Read(-1, ref shortBreak, ref shortAbsorption, out review.ShortLinks);

            (ContextBrainEntryReason, string) Read(int side, ref (int Bar, double Price) breakout,
                ref (int Bar, double Price) absorption, out (double BreakWatch, double AbsWatch, double BreakConfirm, double AbsConfirm) links)
            {
                links = default;
                var reasons = ContextBrainEntryReason.None;
                var notes = new List<string>(2);
                double edge = side > 0 ? priorHigh : priorLow;
                double touch = side > 0 ? review.Low : review.High;

                if (!double.IsNaN(breakout.Price) && bar > breakout.Bar && bar - breakout.Bar <= EntryReasonWindow)
                {
                    if ((review.Close - breakout.Price) * side < 0)
                        breakout.Price = double.NaN;
                    else if ((touch - breakout.Price) * side <= TickSize
                        && (review.Close - breakout.Price) * side >= TickSize && cvdChange * side > 0)
                    {
                        reasons |= ContextBrainEntryReason.Continuation;
                        links.BreakConfirm = breakout.Price;
                        notes.Add($"Continuation ready · retest held {breakout.Price:0.00}");
                        breakout.Price = double.NaN;
                    }
                    else notes.Add($"Continuation watch · awaiting retest + CVD at {breakout.Price:0.00}");
                }

                if (!double.IsNaN(absorption.Price) && bar > absorption.Bar && bar - absorption.Bar <= EntryReasonWindow)
                {
                    if ((touch - absorption.Price) * side < -TickSize)
                        absorption.Price = double.NaN;
                    else if ((review.Close - absorption.Price) * side >= TickSize
                        && (review.Delta * side > 0 || review.CumulativeDelta * side > _cvdClose[1] * side))
                    {
                        reasons |= ContextBrainEntryReason.AbsorptionReversal;
                        links.AbsConfirm = absorption.Price;
                        notes.Add($"Absorption reversal ready · reclaimed {absorption.Price:0.00}");
                        absorption.Price = double.NaN;
                    }
                    else notes.Add($"Absorption watch · awaiting reclaim + delta at {absorption.Price:0.00}");
                }

                if ((review.Close - edge) * side >= TickSize && cvdChange * side > 0
                    && (double.IsNaN(breakout.Price) || bar - breakout.Bar > EntryReasonWindow))
                {
                    breakout = (bar, edge);
                    notes.Add($"Continuation watch · break {edge:0.00} · waiting for retest");
                }

                bool heavy = side > 0 ? review.HeavyBid > 0 : review.HeavyAsk > 0;
                if (heavy && review.Delta * side < 0 && (touch - (side > 0 ? priorLow : priorHigh)) * side <= TickSize)
                {
                    absorption = (bar, touch);
                    notes.Add($"Absorption watch · heavy {(side > 0 ? "Bid" : "Ask")} at {touch:0.00}");
                }
                if (bar - breakout.Bar <= EntryReasonWindow && !double.IsNaN(breakout.Price)) links.BreakWatch = breakout.Price;
                if (bar - absorption.Bar <= EntryReasonWindow && !double.IsNaN(absorption.Price)) links.AbsWatch = absorption.Price;
                return (reasons, notes.Count > 0 ? string.Join(" | ", notes) : "No continuation or absorption confirmation");
            }
        }

        private enum WallPhase { Watching, Broken, Absorbed }
        private sealed class LiquidityObservation
        {
            public int PhaseBar;
            public double Price, ReversalTrigger;
            public long InitialSize;
            public WallPhase Phase;
        }

        private LiquidityObservation observedBidWall, observedAskWall;

        private void EvaluateLiquidityAnalysis(BarReview bar, ContextBrainSnapshot snap, long lowTick, long[] ask, long[] bid)
        {
            if (bar == null || snap == null) return;
            if (bar.Bar == bar.SessionStart || !snap.HasLiveL2 || !snap.IsDepthRecent(bar.Time))
            {
                observedBidWall = observedAskWall = null;
                bar.BidWallAnalysis = bar.AskWallAnalysis = "No fresh depth for this bar";
                return;
            }

            var below = Read(1, ref observedBidWall);
            var above = Read(-1, ref observedAskWall);
            bar.BidWallAnalysis = below.Note;
            bar.AskWallAnalysis = above.Note;
            bar.LiquidityBias = Math.Sign(below.Bias + above.Bias);
            if (below.Bias * above.Bias < 0)
                bar.BidWallAnalysis += " · conflicting confirmation on other side";

            (int Bias, string Note) Read(int side, ref LiquidityObservation wall)
            {
                if (wall != null && bar.Bar - wall.PhaseBar > 6) wall = null;
                if (wall == null)
                {
                    double price = side > 0 ? snap.DefendingBidWall : snap.DefendingAskWall;
                    long size = side > 0 ? snap.DefendingBidWallSize : snap.DefendingAskWallSize;
                    if (size <= 0)
                    {
                        price = side > 0 ? snap.RealisticDownTarget : snap.RealisticUpTarget;
                        size = side > 0 ? snap.RealisticDownTargetSize : snap.RealisticUpTargetSize;
                    }
                    if (size <= 0 || price <= 0 || (bar.Close - price) * side < 0)
                        return (0, "No qualifying displayed wall");
                    wall = new LiquidityObservation { PhaseBar = bar.Bar, Price = price, InitialSize = size };
                    return (0, $"Watch {price:0.00} · {size} displayed");
                }

                double level = wall.Price;
                string label = $"{level:0.00} · initial {wall.InitialSize}";
                double relativeClose = (bar.Close - level) * side;
                double nearest = side > 0 ? bar.Low : bar.High;
                double retestExtreme = side > 0 ? bar.High : bar.Low;
                bool tested = (nearest - level) * side <= 0;
                int index = (int)(ToTickKey(level) - lowTick);
                long executed = index >= 0 && index < bid.Length ? (side > 0 ? bid[index] : ask[index]) : 0;
                if (wall.Phase == WallPhase.Broken)
                {
                    if (relativeClose >= TickSize)
                    {
                        wall = null;
                        return (0, $"Break failed · reclaimed {label}");
                    }
                    if ((retestExtreme - level) * side >= -TickSize && relativeClose <= -TickSize && bar.Delta * side < 0)
                    {
                        wall = null;
                        return (-side, $"Continuation · failed retest of {label} · delta {bar.Delta:+0;-0;0}");
                    }
                    return (0, $"Break through {label} · waiting for retest");
                }
                if (wall.Phase == WallPhase.Absorbed)
                {
                    if (relativeClose <= -TickSize)
                    {
                        wall = null;
                        return (0, $"Reversal failed · closed through {label}");
                    }
                    if ((bar.Close - wall.ReversalTrigger) * side >= TickSize && bar.Delta * side > 0)
                    {
                        wall = null;
                        return (side, $"Reversal confirmed · {label} reclaimed, local extreme broken");
                    }
                    return (0, $"Absorption watch · {label} · need close beyond {wall.ReversalTrigger:0.00}");
                }

                if (tested && relativeClose <= -TickSize && executed > 0)
                {
                    wall.Phase = WallPhase.Broken;
                    wall.PhaseBar = bar.Bar;
                    return (0, $"Traded and closed through {label} · {executed} executed at price · waiting for retest");
                }
                if (tested && relativeClose >= TickSize && executed >= Math.Max(1, wall.InitialSize * 0.5))
                {
                    wall.Phase = WallPhase.Absorbed;
                    wall.PhaseBar = bar.Bar;
                    wall.ReversalTrigger = retestExtreme;
                    return (0, $"Potential absorption · {label} · {executed} executed · reclaimed");
                }

                long displayed = 0;
                bool covered = false;
                lock (_bookLock)
                {
                    var levels = side > 0 ? _liveBids : _liveAsks;
                    if (levels.Count > 0)
                    {
                        double first = levels[0].Price, last = levels[levels.Count - 1].Price;
                        covered = level >= Math.Min(first, last) && level <= Math.Max(first, last);
                        if (covered)
                            foreach (var row in levels)
                                if (Math.Abs(row.Price - level) < TickSize * 0.5) { displayed = row.Volume; break; }
                    }
                }
                if (!tested && covered && displayed == 0)
                {
                    wall = null;
                    return (0, $"Wall no longer displayed · no touch this bar · {label}");
                }
                if (!covered) return (0, $"Watch {label} · level outside current depth coverage");
                return (0, tested ? $"Tested {label} · {executed} executed · no confirmation"
                    : $"Watch {label} · now {displayed} displayed · {Math.Abs(bar.Close - level):0.00} pt away");
            }
        }

        [Display(Name = "Keep Depth Strip History", GroupName = "0. Chart Display", Order = 13)]
        public bool KeepDepthStripHistory { get; set; } = true;

        private sealed class SavedDepthStrip
        {
            public int DomDirection, LiquidityDirection;
            public string DomText, LiquidityText;
        }

        private static readonly object DepthStripFileLock = new object();
        private readonly Dictionary<string, SavedDepthStrip> savedDepthByBar = new Dictionary<string, SavedDepthStrip>(StringComparer.Ordinal);
        private readonly ConcurrentQueue<(string Path, string Row)> depthStripWrites = new ConcurrentQueue<(string, string)>();
        private DateTime savedDepthDay = DateTime.MinValue;
        private int depthStripWriterActive;
        private int depthStripStorageErrorLogged;

        private string DepthStripPath(DateTime day)
        {
            string instrument = string.Concat(Instrument.FullName.Select(c => Path.GetInvalidFileNameChars().Contains(c) ? '_' : c));
            return Path.Combine(NinjaTrader.Core.Globals.UserDataDir, "db", "BrainDepthStrip",
                instrument + "-range-" + BarsPeriod.BaseBarsPeriodValue + "-levels-" + BarsPeriod.Value
                + "-" + day.ToString("yyyyMMdd") + ".tsv");
        }

        private readonly Dictionary<string, string> depthStripReloadIndex = new Dictionary<string, string>(StringComparer.Ordinal);
        private readonly Dictionary<string, string> agreementReloadIndex = new Dictionary<string, string>(StringComparer.Ordinal);

        private static string StripReloadKey(string exactKey)
        {
            var fields = exactKey.Split(':');
            return fields.Length == 7 && long.TryParse(fields[0], out long ticks)
                ? string.Join(":", (ticks / TimeSpan.TicksPerSecond).ToString(System.Globalization.CultureInfo.InvariantCulture),
                    fields[1], fields[2], fields[3], fields[4]) : null;
        }

        private static void BuildStripReloadIndex(IEnumerable<string> exactKeys, Dictionary<string, string> index)
        {
            index.Clear();
            foreach (string exact in exactKeys)
            {
                string relaxed = StripReloadKey(exact);
                if (relaxed == null) continue;
                if (index.ContainsKey(relaxed)) index[relaxed] = null;
                else index[relaxed] = exact;
            }
        }

        private static bool TryGetStripArchive<T>(string exact, Dictionary<string, T> archive,
            Dictionary<string, string> reloadIndex, bool allowRelaxed, out T found)
        {
            if (archive.TryGetValue(exact, out found)) return true;
            if (!allowRelaxed) return false;
            string relaxed = StripReloadKey(exact);
            return relaxed != null && reloadIndex.TryGetValue(relaxed, out string alternate)
                && alternate != null && archive.TryGetValue(alternate, out found);
        }

        private DateTime agreementArchiveDay = DateTime.MinValue;
        private readonly Dictionary<string, (int Votes, double Entry, double Stop, double Target)> archivedAgreements
            = new Dictionary<string, (int, double, double, double)>(StringComparer.Ordinal);

        private void RestoreOrArchiveAgreement(BarReview bar)
        {
            if (!ShowAgreementSignal || bar == null || Instrument == null) return;
            var day = bar.Time.Date;
            string instrument = string.Concat(Instrument.FullName.Select(c => Path.GetInvalidFileNameChars().Contains(c) ? '_' : c));
            string path = Path.Combine(NinjaTrader.Core.Globals.UserDataDir, "db", "BrainDepthStrip",
                instrument + "-agreement-" + day.ToString("yyyyMMdd") + ".tsv");
            if (agreementArchiveDay != day)
            {
                agreementArchiveDay = day;
                archivedAgreements.Clear();
                try
                {
                    lock (DepthStripFileLock)
                    {
                        if (File.Exists(path))
                            foreach (string line in File.ReadLines(path))
                            {
                                var field = line.Split('\t');
                                if (field.Length != 5 || !int.TryParse(field[1], out int votes) || votes < 1
                                    || !double.TryParse(field[2], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out double entry)
                                    || !double.TryParse(field[3], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out double stop)
                                    || !double.TryParse(field[4], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out double target)
                                    || !(entry > 0 && stop > 0 && target > 0 && (stop - entry) * (target - entry) < 0)) continue;
                                archivedAgreements[field[0]] = (votes, entry, stop, target);
                            }
                    }
                }
                catch (Exception error) when (error is IOException || error is UnauthorizedAccessException)
                {
                    ReportDepthStripStorageError(error);
                }
                BuildStripReloadIndex(archivedAgreements.Keys, agreementReloadIndex);
            }

            string key = DepthStripKey(bar);
            if (bar.AgreementVotes == 0
                && TryGetStripArchive(key, archivedAgreements, agreementReloadIndex, State == State.Historical, out var found)
                && found.Votes >= AgreementMinimumVotes)
            {
                var mark = new BarReview
                {
                    Bar = bar.Bar, Low = bar.Low, High = bar.High,
                    EffortScore = found.Target > found.Entry ? 1 : -1,
                    AgreementVotes = found.Votes, AgreementEntry = found.Entry,
                    AgreementStop = found.Stop, AgreementTarget = found.Target
                };
                lock (_visualLock) _agreementMarks.Add(mark);
                return;
            }

            if (State != State.Realtime || Connection.PlaybackConnection != null
                || bar.AgreementVotes <= 0 || archivedAgreements.ContainsKey(key)) return;
            archivedAgreements[key] = (bar.AgreementVotes, bar.AgreementEntry, bar.AgreementStop, bar.AgreementTarget);
            string record = FormattableString.Invariant($"{key}\t{bar.AgreementVotes}\t{bar.AgreementEntry:R}\t{bar.AgreementStop:R}\t{bar.AgreementTarget:R}");
            depthStripWrites.Enqueue((path, record));
            StartDepthStripWriter();
        }

        private string DepthStripKey(BarReview bar)
        {
            return FormattableString.Invariant($"{bar.Time.Ticks}:{ToTickKey(bar.Open)}:{ToTickKey(bar.High)}:{ToTickKey(bar.Low)}:{ToTickKey(bar.Close)}:{bar.BarVolume}:{bar.Delta}");
        }

        private void RestoreOrSaveDepthStrip(BarReview bar, bool hasDepth, BrainStripBar strip)
        {
            if (!KeepDepthStripHistory || Instrument == null) return;
            DateTime day = bar.Time.Date;
            string key = DepthStripKey(bar);
            const int domRow = 3, liquidityRow = 4;
            if (savedDepthDay != day)
            {
                savedDepthDay = day;
                savedDepthByBar.Clear();
                string path = DepthStripPath(day);
                try
                {
                    lock (DepthStripFileLock)
                    {
                        if (File.Exists(path))
                            foreach (string line in File.ReadLines(path))
                            {
                                var fields = line.Split('\t');
                                if (fields.Length != 5 || !int.TryParse(fields[1], out int dom)
                                    || !int.TryParse(fields[2], out int liq) || Math.Abs((long)dom) > 1 || liq < -1 || liq > 2) continue;
                                savedDepthByBar[fields[0]] = new SavedDepthStrip { DomDirection = dom, LiquidityDirection = liq,
                                    DomText = fields[3], LiquidityText = fields[4].Replace(" | ASK · ", "\nASK · ") };
                            }
                    }
                }
                catch (Exception error) when (error is IOException || error is UnauthorizedAccessException)
                {
                    ReportDepthStripStorageError(error);
                }
                BuildStripReloadIndex(savedDepthByBar.Keys, depthStripReloadIndex);
            }

            bool historicalReload = State == State.Historical && Connection.PlaybackConnection == null;
            if ((!hasDepth || historicalReload)
                && TryGetStripArchive(key, savedDepthByBar, depthStripReloadIndex, historicalReload, out var saved))
            {
                strip.Directions[domRow] = saved.DomDirection;
                strip.Directions[liquidityRow] = saved.LiquidityDirection;
                strip.Notes[domRow] = "Saved at bar close · " + saved.DomText;
                strip.Notes[liquidityRow] = "Saved at bar close · " + saved.LiquidityText;
                return;
            }

            if (!hasDepth || State != State.Realtime || Connection.PlaybackConnection != null
                || savedDepthByBar.ContainsKey(key)) return;

            var capture = new SavedDepthStrip
            {
                DomDirection = strip.Directions[domRow], LiquidityDirection = strip.Directions[liquidityRow],
                DomText = strip.Notes[domRow], LiquidityText = strip.Notes[liquidityRow]
            };
            savedDepthByBar[key] = capture;
            string record = string.Join("\t", key, capture.DomDirection.ToString(), capture.LiquidityDirection.ToString(),
                capture.DomText.Replace('\t', ' '), capture.LiquidityText.Replace('\t', ' ').Replace("\r", "").Replace("\n", " | "));
            depthStripWrites.Enqueue((DepthStripPath(day), record));
            StartDepthStripWriter();
        }

        private void StartDepthStripWriter()
        {
            if (System.Threading.Interlocked.CompareExchange(ref depthStripWriterActive, 1, 0) != 0) return;
            System.Threading.Tasks.Task.Run(() =>
            {
                try
                {
                    while (depthStripWrites.TryDequeue(out var item))
                    {
                        try
                        {
                            lock (DepthStripFileLock)
                            {
                                Directory.CreateDirectory(Path.GetDirectoryName(item.Path));
                                File.AppendAllText(item.Path, item.Row + Environment.NewLine);
                            }
                        }
                        catch (Exception error) when (error is IOException || error is UnauthorizedAccessException)
                        {
                            ReportDepthStripStorageError(error);
                        }
                    }
                }
                finally
                {
                    System.Threading.Interlocked.Exchange(ref depthStripWriterActive, 0);
                    if (!depthStripWrites.IsEmpty) StartDepthStripWriter();
                }
            });
        }

        private void ReportDepthStripStorageError(Exception error)
        {
            if (System.Threading.Interlocked.Exchange(ref depthStripStorageErrorLogged, 1) == 0)
                Print("Brain depth strip history: " + error.Message);
        }

        private sealed class AgreementWatch
        {
            public ContextBrainAgreementProposal Source;
            public int Bar;
            public double BreakLevel, AbsorptionLevel;
        }

        private AgreementWatch longAgreementWatch, shortAgreementWatch;
        private ContextBrainAgreementProposal resolvedAgreement;
        private double priorNextWallAbove, priorNextWallBelow;

        private void AdvanceAgreementWatch(BarReview bar)
        {
            resolvedAgreement = null;
            if (bar == null) return;
            if (bar.Bar == bar.SessionStart) longAgreementWatch = shortAgreementWatch = null;
            var notes = new List<string>(2);
            Advance(1, ref longAgreementWatch);
            Advance(-1, ref shortAgreementWatch);
            bar.AgreementLifecycle = string.Join(" | ", notes);

            void Advance(int side, ref AgreementWatch watch)
            {
                var links = side > 0 ? bar.LongLinks : bar.ShortLinks;
                string direction = side > 0 ? "LONG" : "SHORT";
                if (watch != null)
                {
                    var source = watch.Source;
                    bool expired = bar.Bar - watch.Bar > EntryReasonWindow;
                    double adversePrice = side > 0 ? bar.Low : bar.High;
                    bool stopped = (adversePrice - source.ReferencePrice) * side <= -source.MatchedStopPoints;
                    var confirmed = ContextBrainEntryReason.None;
                    if (watch.BreakLevel > 0 && links.BreakConfirm == watch.BreakLevel) confirmed |= ContextBrainEntryReason.Continuation;
                    if (watch.AbsorptionLevel > 0 && links.AbsConfirm == watch.AbsorptionLevel) confirmed |= ContextBrainEntryReason.AbsorptionReversal;
                    if (expired || stopped)
                    {
                        notes.Add(direction + (expired ? " watch expired" : " watch cancelled · original stop distance reached"));
                        watch = null;
                    }
                    else if (confirmed != ContextBrainEntryReason.None)
                    {
                        var proposal = new ContextBrainAgreementProposal(side, source.Votes, bar.Close,
                            source.MatchedStopPoints, source.MatchedTargetPoints, source.Rule, bar.Time, source.InstrumentName,
                            source.Reasons, confirmed, $"Confirmed later · origin {source.BarTime:HH:mm:ss} · "
                                + (side > 0 ? bar.LongEntryContext : bar.ShortEntryContext), source.BarTime);
                        if (resolvedAgreement == null || proposal.Votes > resolvedAgreement.Votes) resolvedAgreement = proposal;
                        else if (proposal.Direction != resolvedAgreement.Direction)
                            notes.Add("Competing confirmed setup · lower-ranked deferred signal");
                        notes.Add($"{direction} {confirmed} confirmed · origin {source.BarTime:HH:mm:ss} · new reference {bar.Close:0.00}");
                        watch = null;
                    }
                    else
                    {
                        if (watch.BreakLevel != links.BreakWatch) watch.BreakLevel = 0;
                        if (watch.AbsorptionLevel != links.AbsWatch) watch.AbsorptionLevel = 0;
                        if (watch.BreakLevel == 0 && watch.AbsorptionLevel == 0)
                        {
                            notes.Add(direction + " watch cancelled · original level invalidated");
                            watch = null;
                        }
                        else notes.Add(direction + " watch pending · waiting at original level");
                    }
                }

                var current = bar.AgreementProposal;
                if (current?.Direction == side && current.EntryReasons == ContextBrainEntryReason.None
                    && (links.BreakWatch > 0 || links.AbsWatch > 0) && (watch == null || current.Votes > watch.Source.Votes))
                {
                    watch = new AgreementWatch { Source = current, Bar = bar.Bar, BreakLevel = links.BreakWatch, AbsorptionLevel = links.AbsWatch };
                    notes.Add($"{direction} ★ {current.Votes} watch · break {links.BreakWatch:0.00}, absorption {links.AbsWatch:0.00}");
                }
            }
        }

        private void PublishResolvedAgreement(BarReview bar)
        {
            if (bar == null || State != State.Realtime) return;
            var current = bar.AgreementProposal;
            if (resolvedAgreement != null && (current == null || current.EntryReasons == ContextBrainEntryReason.None
                || (current.Direction == resolvedAgreement.Direction && current.Votes < resolvedAgreement.Votes)))
                ContextBrainAgreementFeed.Publish(ChartControl, resolvedAgreement);
            if (current != null) ContextBrainAgreementFeed.Publish(ChartControl, current);
        }

        private (int Side, double Level, string Note) ReadNextLevel(BarReview bar, ContextBrainSnapshot snap,
            bool depthValid, int price, int cvd, int tape)
        {
            double above = 0, below = 0, currentWallAbove = 0, currentWallBelow = 0;
            string aboveSource = "", belowSource = "";

            if (depthValid)
            {
                AddWall(snap.DefendingAskWall, snap.DefendingAskWallSize);
                AddWall(snap.DefendingBidWall, snap.DefendingBidWallSize);
                AddWall(snap.RealisticUpTarget, snap.RealisticUpTargetSize);
                AddWall(snap.RealisticDownTarget, snap.RealisticDownTargetSize);
            }
            foreach (var swing in _swingHighs)
                if (!swing.Broken && swing.Price > bar.Close) Add(swing.Price, "swing high");
            foreach (var swing in _swingLows)
                if (!swing.Broken && swing.Price < bar.Close) Add(swing.Price, "swing low");
            Add(snap.SessionVah, "session VAH");
            Add(snap.SessionVal, "session VAL");
            Add(snap.SessionPoc, "session POC");
            Add(snap.PriorVah, "prior VAH");
            Add(snap.PriorVal, "prior VAL");
            Add(snap.PriorPoc, "prior POC");

            int side = 0;
            string reason = "Price structure and flow do not agree";
            if (bar.LiquidityBias != 0 && (price == bar.LiquidityBias || cvd == bar.LiquidityBias || tape == bar.LiquidityBias)
                && price != -bar.LiquidityBias)
            {
                side = bar.LiquidityBias;
                reason = "Confirmed liquidity reaction with supporting price or flow";
            }
            else if (price != 0 && bar.LiquidityBias != -price
                && ((cvd == price && tape != -price) || (tape == price && cvd != -price)))
            {
                side = price;
                reason = cvd == price ? "Price structure + CVD agree" : "Price structure + fast tape progress agree";
            }
            else if (price != 0 && bar.LiquidityBias == -price)
                reason = "Confirmed liquidity reaction conflicts with price structure";

            bool upperWallLost = depthValid && priorNextWallAbove > bar.High && priorNextWallAbove != currentWallAbove
                && (currentWallAbove == 0 || currentWallAbove > priorNextWallAbove);
            bool lowerWallLost = depthValid && priorNextWallBelow > 0 && priorNextWallBelow < bar.Low
                && priorNextWallBelow != currentWallBelow && (currentWallBelow == 0 || currentWallBelow < priorNextWallBelow);
            if (bar.Bar == bar.SessionStart) upperWallLost = lowerWallLost = false;
            priorNextWallAbove = currentWallAbove;
            priorNextWallBelow = currentWallBelow;
            double target = side > 0 ? above : side < 0 ? below : 0;
            if (side != 0 && target > 0 && Math.Abs(target - bar.Close) > MaxScalpTargetPts)
            {
                reason = $"Closest level in favored direction is beyond {MaxScalpTargetPts:0.##} pt";
                side = 0;
                target = 0;
            }
            if (side != 0 && target <= 0)
            {
                side = 0;
                reason = "No eligible level in the favored direction";
            }
            string headline = side == 0 ? "No clear direction" : $"{(side > 0 ? "Up" : "Down")} toward {target:0.00}";
            string note = $"{headline} · {reason}\nAbove · {Describe(above, aboveSource)}\nBelow · {Describe(below, belowSource)}"
                + (upperWallLost ? "\nPrior upper wall weakened or no longer qualified" : "")
                + (lowerWallLost ? "\nPrior lower wall weakened or no longer qualified" : "")
                + (depthValid ? "" : "\nLive depth unavailable · structural levels only");
            bar.NextAbove = above;
            bar.NextBelow = below;
            bar.NextPreferred = target;
            bar.NextAboveSource = aboveSource;
            bar.NextBelowSource = belowSource;
            return (side, target, note);

            void AddWall(double level, long size)
            {
                if (size <= 0 || level <= 0) return;
                if (level > bar.Close && (currentWallAbove == 0 || level < currentWallAbove)) currentWallAbove = level;
                if (level < bar.Close && (currentWallBelow == 0 || level > currentWallBelow)) currentWallBelow = level;
                Add(level, $"L2 wall · {size} displayed");
            }

            void Add(double level, string source)
            {
                if (level <= 0 || Math.Abs(level - bar.Close) < TickSize * 0.5) return;
                if (level > bar.Close && (above == 0 || level < above))
                { above = level; aboveSource = source; }
                else if (level < bar.Close && (below == 0 || level > below))
                { below = level; belowSource = source; }
            }

            string Describe(double level, string source) => level > 0
                ? $"{level:0.00} · {Math.Abs(level - bar.Close):0.##} pt · {source}" : "No eligible level";
        }

        private void CaptureDirectionStrip(BarReview bar, ContextBrainSnapshot snap)
        {
            if (bar == null || snap == null || (!ShowBrainDirectionStrip && !SaveReviewJournal)) return;
            bool hasPrior = bar.Bar - bar.SessionStart >= 3;
            double priorLow = hasPrior ? Math.Min(Low[1], Math.Min(Low[2], Low[3])) : double.NaN;
            double priorHigh = hasPrior ? Math.Max(High[1], Math.Max(High[2], High[3])) : double.NaN;
            int price = 0;
            string priceNote = "No directional price break";
            if (hasPrior)
            {
                if (bar.Close < priorLow || (bar.Low < Low[1] && Low[1] < Low[2] && bar.High <= High[1]))
                { price = -1; priceNote = bar.Close < priorLow ? $"Closed below prior 3-bar low {priorLow:0.00}" : "Successive lower lows"; }
                else if (bar.Close > priorHigh || (bar.High > High[1] && High[1] > High[2] && bar.Low >= Low[1]))
                { price = 1; priceNote = bar.Close > priorHigh ? $"Closed above prior 3-bar high {priorHigh:0.00}" : "Successive higher highs"; }
            }
            else priceNote = "Waiting for 3 prior session bars";

            double cvdChange = hasPrior ? bar.CumulativeDelta - _cvdClose[3] : double.NaN;
            int cvd = hasPrior ? Math.Sign(cvdChange) : 0;
            int tape = bar.Tape?.Fast == true && bar.Tape.Response == "Progress" ? bar.Tape.Direction : 0;
            bool depthValid = snap.HasLiveL2 && snap.IsDepthRecent(bar.Time);
            long bid = snap.NearBidContracts, ask = snap.NearAskContracts;
            int depth = !depthValid || bid + ask == 0 ? 0 : bid >= 1.2 * ask ? 1 : ask >= 1.2 * bid ? -1 : 0;
            string walls = depthValid
                ? $"Near DOM {bid} Bid / {ask} Ask · wall below {snap.RealisticDownTargetSize} @ {snap.RealisticDownTarget:0.00}"
                    + $" · above {snap.RealisticUpTargetSize} @ {snap.RealisticUpTarget:0.00}"
                    + " · size 0 = no qualifying wall"
                : "Level 2 unavailable at bar close";
            int brain = Math.Abs(snap.AllowedDirection) == 1 ? snap.AllowedDirection : 0;
            var next = ReadNextLevel(bar, snap, depthValid, price, cvd, tape);
            bar.NextLevelAnalysis = next.Note;
            var proposal = resolvedAgreement ?? bar.AgreementProposal;
            if (proposal != null && next.Side == -proposal.Direction)
                bar.AgreementLifecycle = (bar.AgreementLifecycle + " | Agreement direction conflicts with NEXT " + next.Level.ToString("0.00")).TrimStart(' ', '|');
            if (!ShowBrainDirectionStrip) return;
            const int liquidityWatching = 2;
            int liquidityCell = bar.LiquidityBias != 0 ? bar.LiquidityBias
                : depthValid && (observedBidWall != null || observedAskWall != null) ? liquidityWatching : 0;
            var point = new BrainStripBar
            {
                Time = bar.Time,
                PreferredLevel = next.Level,
                Directions = new[] { price, cvd, tape, depth, liquidityCell, brain, next.Side },
                Notes = new[]
                {
                    priceNote + " · " + (snap.LastStructureTag ?? "No recorded structure"),
                    hasPrior ? $"CVD change over 3 bars {cvdChange:+0;-0;0} · bar delta {bar.Delta:+0;-0;0}" : "Waiting for 3 prior session bars",
                    bar.Tape == null ? "Tape unavailable" : $"{bar.Tape.Response ?? "No response"} · {(bar.Tape.Fast ? "Fast" : "Normal")}"
                        + (bar.Tape.Ratio.HasValue ? $" · {bar.Tape.Ratio.Value:0.0}×" : "") + " · only fast progress supplies a vote",
                    walls + " · displayed size balance, no entry vote",
                    $"BID · {bar.BidWallAnalysis}\nASK · {bar.AskWallAnalysis}",
                    $"{snap.RegimeLabel} · {snap.ActionBadge} · {snap.ActionDetail}",
                    next.Note + (string.IsNullOrEmpty(bar.AgreementLifecycle) ? "" : "\n" + bar.AgreementLifecycle)
                        + $"\nLONG · {bar.LongEntryContext}\nSHORT · {bar.ShortEntryContext}"
                }
            };
            RestoreOrSaveDepthStrip(bar, depthValid, point);
            lock (_visualLock) bar.DirectionStrip = point;
        }

        private void DrawDirectionStrip(ChartControl chart, SharpDX.DirectWrite.TextFormat format)
        {
            directionStripHits = Array.Empty<(RectangleF, BrainStripBar)>();
            if (!ShowBrainDirectionStrip || ChartBars == null || ChartPanel == null) return;
            float left = (float)chart.CanvasLeft, right = (float)chart.CanvasRight - 52;
            float top = (float)(ChartPanel.Y + ChartPanel.H) - 37 - DirectionStripLabels.Length * DirectionStripRowHeight;
            if (right - left < 80 || top < ChartPanel.Y) return;
            var columnData = new List<(int Index, BrainStripBar Bar)>();
            lock (_visualLock)
                for (int index = ChartBars.FromIndex; index <= ChartBars.ToIndex; index++)
                    if (_reviews.TryGetValue(index, out var review) && review.DirectionStrip != null)
                        columnData.Add((index, review.DirectionStrip));

            var hits = new List<(RectangleF, BrainStripBar)>();
            using (var up = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(22, 135, 98, 255)))
            using (var down = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(165, 48, 65, 255)))
            using (var watch = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(149, 106, 31, 255)))
            using (var neutral = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(47, 55, 69, 255)))
            using (var baseFill = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(13, 20, 31, 255)))
            using (var text = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(222, 235, 249, 255)))
            {
                RenderTarget.FillRectangle(new RectangleF(left, top, right - left + 52, DirectionStripLabels.Length * DirectionStripRowHeight), baseFill);
                foreach (var column in columnData)
                {
                    float x = chart.GetXByBarIndex(ChartBars, column.Index);
                    float step = column.Index > 0 ? x - chart.GetXByBarIndex(ChartBars, column.Index - 1) : 4;
                    float start = Math.Max(left, x - Math.Max(1, step) / 2);
                    float end = Math.Min(right, x + Math.Max(1, step) / 2);
                    if (end <= start) continue;
                    var hit = new RectangleF(start, top, end - start, DirectionStripLabels.Length * DirectionStripRowHeight);
                    hits.Add((hit, column.Bar));
                    for (int row = 0; row < DirectionStripLabels.Length; row++)
                    {
                        int side = column.Bar.Directions[row];
                        var cell = new RectangleF(start, top + row * DirectionStripRowHeight,
                            Math.Max(1, end - start - 1), DirectionStripRowHeight - 1);
                        RenderTarget.FillRectangle(cell, side == 2 ? watch : side > 0 ? up : side < 0 ? down : neutral);
                        if (row == DirectionStripLabels.Length - 1 && side != 0 && cell.Width >= 10)
                            RenderTarget.DrawText(cell.Width >= 68
                                ? $"{(side > 0 ? "▲" : "▼")} {column.Bar.PreferredLevel:0.00}"
                                : side > 0 ? "▲" : "▼", format, cell, text, DrawTextOptions.Clip);
                    }
                }
                for (int row = 0; row < DirectionStripLabels.Length; row++)
                    RenderTarget.DrawText(DirectionStripLabels[row], format,
                        new RectangleF(right, top + row * DirectionStripRowHeight, 52, DirectionStripRowHeight), text, DrawTextOptions.Clip);
            }
            directionStripHits = hits.ToArray();
            if (directionHoverRequested) return;
            directionHoverRequested = true;
            chart.Dispatcher.InvokeAsync(() =>
            {
                if (State == State.Terminated) return;
                directionHoverChart = chart;
                directionMouseHandler = ShowDirectionStripHover;
                chart.AddHandler(System.Windows.Input.Mouse.MouseMoveEvent, directionMouseHandler, true);
                chart.MouseLeave += HideDirectionStripHover;
            });
        }

        private void ShowDirectionStripHover(object sender, System.Windows.Input.MouseEventArgs e)
        {
            if (SkipPlaybackGraphics) return;
            if (!(sender is ChartControl chart) || chart.PresentationSource == null)
            {
                HideDirectionStripHover(sender, e);
                return;
            }
            var mouse = e.GetPosition(chart);
            var point = new System.Windows.Point(
                ChartingExtensions.ConvertToHorizontalPixels(mouse.X, chart.PresentationSource),
                ChartingExtensions.ConvertToVerticalPixels(mouse.Y, chart.PresentationSource));
            foreach (var hit in directionStripHits)
            {
                if (point.X < hit.Rect.Left || point.X >= hit.Rect.Right || point.Y < hit.Rect.Top || point.Y >= hit.Rect.Bottom) continue;
                int row = (int)((point.Y - hit.Rect.Top) / DirectionStripRowHeight);
                if (directionHoverBar == hit.Bar && directionHoverRow == row) return;
                directionHoverPoint = point;
                directionHoverBar = hit.Bar;
                directionHoverRow = row;
                directionHoverChart.InvalidateVisual();
                return;
            }
            HideDirectionStripHover(sender, e);
        }

        private void HideDirectionStripHover(object sender, System.Windows.Input.MouseEventArgs e)
        {
            if (directionHoverBar == null) return;
            directionHoverBar = null;
            directionHoverRow = -1;
            directionHoverChart?.InvalidateVisual();
        }

        private void DrawDirectionStripHover()
        {
            if (!ShowBrainDirectionStrip || directionHoverBar == null || directionHoverRow < 0 || ChartPanel == null) return;
            int row = directionHoverRow;
            if (!directionStripHits.Any(hit => hit.Bar == directionHoverBar
                && directionHoverPoint.X >= hit.Rect.Left && directionHoverPoint.X < hit.Rect.Right
                && directionHoverPoint.Y >= hit.Rect.Top + row * DirectionStripRowHeight
                && directionHoverPoint.Y < hit.Rect.Top + (row + 1) * DirectionStripRowHeight)) return;

            string message = $"{directionHoverBar.Time:HH:mm:ss}  ·  {DirectionStripLabels[row]}\n{directionHoverBar.Notes[row]}";
            float width = Math.Min(410, (float)ChartPanel.W - 12);
            float maxHeight = Math.Min(180, (float)ChartPanel.H - 12);
            if (width <= 60 || maxHeight <= 25) return;
            using (var format = _microFont.ToDirectWriteTextFormat())
            using (var factory = new SharpDX.DirectWrite.Factory())
            using (var layout = new SharpDX.DirectWrite.TextLayout(factory, message, format, width - 16, maxHeight - 12))
            using (var fill = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(13, 21, 36, 252)))
            using (var edge = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(122, 174, 225, 255)))
            {
                float height = Math.Min(maxHeight, layout.Metrics.Height + 12);
                float x = Math.Max((float)ChartPanel.X + 4, Math.Min((float)directionHoverPoint.X + 10, (float)(ChartPanel.X + ChartPanel.W) - width - 4));
                float y = Math.Max((float)ChartPanel.Y + 4, (float)directionHoverPoint.Y - height - 14);
                var box = new RectangleF(x, y, width, height);
                RenderTarget.FillRectangle(box, fill);
                RenderTarget.DrawRectangle(box, edge);
                RenderTarget.DrawTextLayout(new Vector2(x + 8, y + 6), layout, edge, DrawTextOptions.Clip);
            }
        }

        private void DetachDirectionStripHover()
        {
            var chart = directionHoverChart;
            if (chart == null) return;
            chart.Dispatcher.InvokeAsync(() =>
            {
                if (directionMouseHandler != null) chart.RemoveHandler(System.Windows.Input.Mouse.MouseMoveEvent, directionMouseHandler);
                chart.MouseLeave -= HideDirectionStripHover;
                directionHoverBar = null;
            });
        }

        private void DrawDeepEffortZones(ChartControl chart, ChartScale scale, float rightBound)
        {
            var zones = _effortZones;
            if (zones.Length == 0) return;
            using (var bull = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, EffortColor(DeepEffortAskColor)))
            using (var bear = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, EffortColor(DeepEffortBidColor)))
            {
                using (var bullBorder = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, EffortColor(DeepEffortAskBorderColor)))
                using (var bearBorder = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, EffortColor(DeepEffortBidBorderColor)))
                {
                    int drawn = 0;
                    foreach (var zone in zones)
                    {
                        if (zone.StartBar > ChartBars.ToIndex || (zone.EndBar >= 0 && zone.EndBar < ChartBars.FromIndex)
                            || zone.Bottom > scale.MaxValue || zone.Top < scale.MinValue) continue;
                        float left = zone.StartBar < ChartBars.FromIndex ? (float)chart.CanvasLeft
                            : chart.GetXByBarIndex(ChartBars, zone.StartBar);
                        float right = zone.EndBar < 0 || zone.EndBar > ChartBars.ToIndex ? rightBound
                            : Math.Min(rightBound, chart.GetXByBarIndex(ChartBars, zone.EndBar));
                        if (right <= left) continue;
                        float top = scale.GetYByValue(Math.Min(zone.Top, scale.MaxValue));
                        float bottom = scale.GetYByValue(Math.Max(zone.Bottom, scale.MinValue));
                        var brush = zone.IsBullish ? bull : bear;
                        var area = new RectangleF(left, top, right - left, Math.Max(1f, bottom - top));
                        brush.Opacity = DeepEffortZoneOpacity / 100f;
                        RenderTarget.FillRectangle(area, brush);
                        if (ShowDeepEffortZoneBorders)
                        {
                            RenderTarget.DrawRectangle(area, zone.IsBullish ? bullBorder : bearBorder, DeepEffortZoneLineWidth);
                        }
                        if (DeepEffortZoneLimit > 0 && ++drawn >= DeepEffortZoneLimit) break;
                    }
                }
            }
        }

        private static SharpDX.Color EffortColor(Brush brush)
        {
            var color = (brush as SolidColorBrush)?.Color ?? Colors.White;
            return new SharpDX.Color(color.R, color.G, color.B, color.A);
        }

        private void DrawDeepEffortStudies(ChartControl chart, ChartScale scale, List<RectangleF> obstacles)
        {
            BarReview[] bars;
            lock (_visualLock)
                bars = _reviews.Values.Where(bar => bar.Bar >= ChartBars.FromIndex && bar.Bar <= ChartBars.ToIndex)
                    .OrderBy(bar => bar.Bar).ToArray();

            using (var up = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(78, 210, 115, 220)))
            using (var down = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(231, 106, 125, 220)))
            using (var buy = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(255, 215, 0, 225)))
            using (var sell = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(238, 130, 238, 225)))
            {
                BarReview previous = null;
                foreach (var bar in bars)
                {
                    float x = chart.GetXByBarIndex(ChartBars, bar.Bar);
                    if (DeepEffortShowEma20 && previous != null && previous.Bar == bar.Bar - 1
                        && previous.EffortEma > 0 && bar.EffortEma > 0)
                        RenderTarget.DrawLine(new Vector2(chart.GetXByBarIndex(ChartBars, previous.Bar), scale.GetYByValue(previous.EffortEma)),
                            new Vector2(x, scale.GetYByValue(bar.EffortEma)), bar.EffortEma >= previous.EffortEma ? up : down, 1.4f);
                    if (DeepEffortShowCvdDots && bar.EffortCvd != 0)
                    {
                        bool bull = bar.EffortCvd > 0;
                        double price = bull ? bar.Low - 6 * TickSize : bar.High + 6 * TickSize;
                        if (price >= scale.MinValue && price <= scale.MaxValue)
                        {
                            float y = scale.GetYByValue(price);
                            RenderTarget.FillEllipse(new SharpDX.Direct2D1.Ellipse(new Vector2(x, y), 3, 3), bull ? buy : sell);
                            obstacles.Add(new RectangleF(x - 4, y - 4, 8, 8));
                        }
                    }
                    previous = bar;
                }
            }
        }

        private static readonly SharpDX.Direct2D1.GradientStop[] TapeHaloStops =
        {
            new SharpDX.Direct2D1.GradientStop { Position = 0f, Color = new Color4(1f, 0.81f, 0.42f, 1f) },
            new SharpDX.Direct2D1.GradientStop { Position = 0.27f, Color = new Color4(1f, 0.69f, 0.21f, 0.68f) },
            new SharpDX.Direct2D1.GradientStop { Position = 0.62f, Color = new Color4(1f, 0.61f, 0.14f, 0.22f) },
            new SharpDX.Direct2D1.GradientStop { Position = 1f, Color = new Color4(1f, 0.61f, 0.14f, 0f) }
        };

        private int _tapePulseBar = -1;
        private long _tapePulseStart;
        private System.Windows.Threading.DispatcherTimer _tapePulseTimer;

        private double TapePulseElapsed => (System.Diagnostics.Stopwatch.GetTimestamp() - _tapePulseStart)
            / (double)System.Diagnostics.Stopwatch.Frequency;

        private void BeginTapePulse(ChartControl chart, int bar)
        {
            if (_tapePulseBar == bar || !chart.Dispatcher.CheckAccess()) return;
            _tapePulseBar = bar;
            _tapePulseStart = System.Diagnostics.Stopwatch.GetTimestamp();
            if (_tapePulseTimer == null)
            {
                _tapePulseTimer = new System.Windows.Threading.DispatcherTimer
                {
                    Interval = TimeSpan.FromMilliseconds(55)
                };
                _tapePulseTimer.Tick += (sender, args) =>
                {
                    if (State == State.Terminated || SkipPlaybackGraphics || !ShowTapeSpeedMarkers || TapePulseElapsed >= 1.3)
                        _tapePulseTimer.Stop();
                    if (State != State.Terminated && !SkipPlaybackGraphics) ForceRefresh();
                };
            }
            _tapePulseTimer.Start();
        }

        private void DrawTapeGlowAndPhaseStarts(ChartControl chart, ChartScale scale, float rightBound,
            SharpDX.DirectWrite.TextFormat format)
        {
            bool drawGlow = EnableTapeSpeed && ShowTapeSpeedMarkers;
            var visible = new List<BarReview>();
            int first = ChartBars.FromIndex, last = ChartBars.ToIndex;
            lock (_visualLock)
            {
                for (int bar = first; bar <= last; bar++)
                    if (_reviews.TryGetValue(bar, out var review)
                        && ((drawGlow && review.Tape?.Fast == true) || (ShowSessionPhaseMarkers && review.SessionPhaseStart != null)))
                        visible.Add(review);
            }
            string livePhaseStart = null;
            int formingBar = Bars.Count - 1;
            var latest = _latestReview;
            var marketTime = _snapshot.MarketTime;
            if (ShowSessionPhaseMarkers && State == State.Realtime && latest?.SessionPhase != null
                && formingBar > latest.Bar && formingBar >= first && formingBar <= last && marketTime > latest.Time)
            {
                string livePhase = ReadSessionContext(marketTime).Phase;
                if (livePhase != latest.SessionPhase) livePhaseStart = livePhase;
            }
            if (visible.Count == 0 && livePhaseStart == null) return;

            float canvasLeft = (float)chart.CanvasLeft;
            float top = (float)ChartPanel.Y, bottom = top + (float)ChartPanel.H;
            float lastLabelRight = canvasLeft;
            if (drawGlow && State == State.Realtime && latest?.Tape?.Fast == true
                && latest.Bar >= first && latest.Bar <= last && marketTime >= latest.Time && (marketTime - latest.Time).TotalSeconds <= 3)
                BeginTapePulse(chart, latest.Bar);

            using (var stops = drawGlow ? new SharpDX.Direct2D1.GradientStopCollection(RenderTarget, TapeHaloStops) : null)
            using (var glow = drawGlow ? new SharpDX.Direct2D1.RadialGradientBrush(RenderTarget,
                new RadialGradientBrushProperties { RadiusX = 1f, RadiusY = 1f }, stops) : null)
            using (var phase = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(148, 193, 236, 225)))
            using (var fill = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(16, 26, 42, 222)))
            {
                foreach (var bar in visible)
                {
                    float x = chart.GetXByBarIndex(ChartBars, bar.Bar);
                    if (x < canvasLeft || x > rightBound) continue;
                    if (drawGlow && bar.Tape?.Fast == true && bar.High >= scale.MinValue && bar.Low <= scale.MaxValue)
                    {
                        int neighbor = bar.Bar < last ? bar.Bar + 1 : bar.Bar - 1;
                        float spacing = neighbor >= 0 ? Math.Abs(x - chart.GetXByBarIndex(ChartBars, neighbor)) : 12f;
                        float y1 = scale.GetYByValue(Math.Min(bar.High, scale.MaxValue));
                        float y2 = scale.GetYByValue(Math.Max(bar.Low, scale.MinValue));
                        float centerX = Math.Min(rightBound - 2f, x + spacing * 0.38f);
                        float centerY = (y1 + y2) * 0.5f;
                        float radiusX = Math.Min(10f, Math.Max(2f, spacing * 0.23f));
                        float radiusY = Math.Max(4f, (y2 - y1) * 0.65f + 4f);
                        radiusX = Math.Min(radiusX, Math.Min(centerX - canvasLeft, rightBound - centerX));
                        radiusY = Math.Min(radiusY, Math.Min(centerY - top, bottom - centerY));
                        if (radiusX > 0 && radiusY > 0)
                        {
                            double extra = Math.Max(0, bar.Tape.Ratio.GetValueOrDefault() / TapeFastMultiplier - 1);
                            float strength = (float)(0.38 + 0.62 * extra / (1 + extra));
                            double elapsed = _tapePulseBar == bar.Bar ? TapePulseElapsed : 2;
                            float pulse = elapsed < 1.3 ? (float)Math.Pow(Math.Sin(Math.PI * elapsed / 1.3), 0.7) : 0f;
                            glow.Center = new Vector2(centerX, centerY);
                            glow.RadiusX = radiusX;
                            glow.RadiusY = radiusY;
                            glow.Opacity = strength + (1f - strength) * pulse;
                            RenderTarget.FillEllipse(new SharpDX.Direct2D1.Ellipse(glow.Center, radiusX, radiusY), glow);
                        }
                    }

                    if (ShowSessionPhaseMarkers && bar.SessionPhaseStart != null)
                        DrawPhaseStart(x, bar.SessionPhaseStart);
                }
                if (livePhaseStart != null)
                    DrawPhaseStart(chart.GetXByBarIndex(ChartBars, formingBar), livePhaseStart);

                void DrawPhaseStart(float x, string label)
                {
                    if (x < canvasLeft || x > rightBound) return;
                    float markerTop = top + 29f;
                    RenderTarget.DrawLine(new Vector2(x, markerTop), new Vector2(x, markerTop + 13f), phase, 1.5f);
                    float width = Math.Max(60f, label.Length * 5.3f + 11f);
                    if (x < lastLabelRight || x + width + 4f > rightBound) return;
                    var tag = new RectangleF(x + 4f, markerTop, width, 13f);
                    RenderTarget.FillRectangle(tag, fill);
                    RenderTarget.DrawText(label, format, tag, phase, DrawTextOptions.Clip);
                    lastLabelRight = tag.Right + 8f;
                }
            }
        }

        private void DrawDeepEffortSignals(ChartControl chart, ChartScale scale, float rightBound,
            SharpDX.DirectWrite.TextFormat format)
        {
            var signals = new List<BarReview>();
            var obstacles = new List<RectangleF>();
            int first = ChartBars.FromIndex, last = ChartBars.ToIndex;
            lock (_visualLock)
            {
                for (int bar = last; bar >= Math.Max(first, _currentBarIdx - 2399); bar--)
                {
                    if (!_reviews.TryGetValue(bar, out var review)) continue;
                    if (ShowDeepEffortSignals && review.EffortLabel != null) signals.Add(review);
                    if (!ShowAtasAbsorptionBubbles) continue;
                    if (review.HeavyAsk > 0) Reserve(bar, review.HeavyAskTick * TickSize, 24, 24);
                    if (review.HeavyBid > 0) Reserve(bar, review.HeavyBidTick * TickSize, 24, 24);
                }
                if (signals.Count == 0 && !DeepEffortShowEma20 && !DeepEffortShowCvdDots) return;
                foreach (var marker in _chartMarkers)
                    if (marker.BarIdx >= first && marker.BarIdx <= last && MarkerPriority(marker) > 0)
                        Reserve(marker.BarIdx, marker.Price, 62, 34);
            }

            if (DeepEffortShowEma20 || DeepEffortShowCvdDots)
                DrawDeepEffortStudies(chart, scale, obstacles);

            using (var fill = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(13, 20, 32, 245)))
            using (var bull = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(69, 228, 168, 255)))
            using (var bear = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(235, 138, 245, 255)))
            {
                foreach (var signal in signals)
                {
                    bool isBull = signal.EffortScore > 0;
                    double price = isBull ? signal.Low : signal.High;
                    if (price < scale.MinValue || price > scale.MaxValue) continue;
                    float x = chart.GetXByBarIndex(ChartBars, signal.Bar);
                    float y = scale.GetYByValue(price);
                    string label = (isBull ? "▲ " : "▼ ") + signal.EffortLabel.Split('·')[0].TrimEnd();
                    if (!DeepEffortShowScoreLabel) label = label.Substring(0, label.LastIndexOf(' '));
                    if (signal.ExperimentalBboStatus == "Confirmed") label += "  BBO";
                    float width = Math.Max(74, label.Length * 6.3f);
                    float left = Math.Max((float)chart.CanvasLeft, Math.Min(x - width / 2, rightBound - width));
                    if (left + width > rightBound) continue;
                    for (int lane = 0; lane < 4; lane++)
                    {
                        float offset = 21 + lane * 18;
                        var rect = new RectangleF(left, isBull ? y + offset - 8 : y - offset - 8, width, 16);
                        if (rect.Top < ChartPanel.Y || rect.Bottom > ChartPanel.Y + ChartPanel.H) continue;
                        if (obstacles.Any(r => r.Left < rect.Right + 3 && r.Right > rect.Left - 3
                            && r.Top < rect.Bottom + 3 && r.Bottom > rect.Top - 3)) continue;
                        var pill = new RoundedRectangle { Rect = rect, RadiusX = 5, RadiusY = 5 };
                        var accent = isBull ? bull : bear;
                        RenderTarget.FillRoundedRectangle(pill, fill);
                        RenderTarget.DrawRoundedRectangle(pill, accent, 1f);
                        RenderTarget.DrawText(label, format, rect, accent, DrawTextOptions.Clip);
                        obstacles.Add(rect);
                        break;
                    }
                }
            }

            void Reserve(int bar, double price, float halfWidth, float halfHeight)
            {
                if (price < scale.MinValue || price > scale.MaxValue) return;
                float x = chart.GetXByBarIndex(ChartBars, bar), y = scale.GetYByValue(price);
                obstacles.Add(new RectangleF(x - halfWidth, y - halfHeight, halfWidth * 2, halfHeight * 2));
            }
        }

        private void DrawAtasHvn(ChartControl chart, ChartScale scale, float rightBound,
            SharpDX.DirectWrite.TextFormat rightFont)
        {
            if (_atasHvnStudy == null || (!ShowAtasHvnBands && !ShowAtasHvnHistograms)) return;
            int first = ChartBars.FromIndex, last = ChartBars.ToIndex;
            float canvasLeft = (float)chart.CanvasLeft;
            AtasHvnStudy.Node[] nodes;
            AtasHvnStudy.Histogram[] profiles;
            lock (_visualLock)
            {
                nodes = ShowAtasHvnBands ? _atasHvnStudy.GetVisible(first, last, true) : Array.Empty<AtasHvnStudy.Node>();
                profiles = ShowAtasHvnHistograms ? _atasHvnStudy.GetHistograms(first, last, false) : Array.Empty<AtasHvnStudy.Histogram>();
            }

            using (var band = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(100, 149, 237, 35)))
            using (var poc = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(255, 165, 0, 45)))
            using (var pocLine = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(255, 180, 62, 162)))
            using (var text = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(239, 242, 249, 245)))
            using (var ask = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(77, 224, 130, 245)))
            using (var bid = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(255, 108, 115, 245)))
            {
                foreach (var profile in profiles)
                {
                    float origin = chart.GetXByBarIndex(ChartBars, profile.First);
                    float end = Math.Min(rightBound, chart.GetXByBarIndex(ChartBars, Math.Min(last, profile.Last)));
                    float width = Math.Min(72f, (end - origin) * 0.48f);
                    if (width < 2f || origin + width <= canvasLeft) continue;
                    foreach (var row in profile.Volume)
                    {
                        double price = row.Key * TickSize;
                        if (price < scale.MinValue || price > scale.MaxValue) continue;
                        float x = Math.Max(origin, canvasLeft);
                        float rowEnd = origin + width * row.Value / profile.Peak;
                        if (rowEnd <= x) continue;
                        float top = scale.GetYByValue(price + TickSize / 2);
                        float bottom = scale.GetYByValue(price - TickSize / 2);
                        RenderTarget.FillRectangle(new RectangleF(x, top, rowEnd - x, Math.Max(1f, bottom - top)),
                            row.Key == profile.PocTick ? pocLine : band);
                    }
                }

                foreach (var node in nodes)
                {
                    double high = (node.High + 0.5) * TickSize, low = (node.Low - 0.5) * TickSize;
                    if (high < scale.MinValue || low > scale.MaxValue) continue;
                    float x = node.StartBar < first ? canvasLeft : chart.GetXByBarIndex(ChartBars, node.StartBar);
                    float end = node.TouchBar < 0 || node.TouchBar > last ? rightBound
                        : Math.Min(rightBound, chart.GetXByBarIndex(ChartBars, node.TouchBar));
                    if (end <= x) continue;
                    float top = scale.GetYByValue(Math.Min(high, scale.MaxValue));
                    float bottom = scale.GetYByValue(Math.Max(low, scale.MinValue));
                    var area = new RectangleF(x, top, end - x, Math.Max(1f, bottom - top));
                    RenderTarget.FillRectangle(area, node.IsPoc ? poc : band);
                    double pocPrice = node.PocTick * TickSize;
                    if (node.IsPoc && pocPrice >= scale.MinValue && pocPrice <= scale.MaxValue)
                    {
                        float y = scale.GetYByValue(pocPrice);
                        RenderTarget.DrawLine(new Vector2(x, y), new Vector2(end, y), pocLine, 1f);
                    }

                    long total = node.Ask + node.Bid;
                    if (total <= 0 || area.Width < 96f || area.Height < 13f) continue;
                    bool askDominant = node.Ask >= node.Bid;
                    string share = $"| {(double)Math.Max(node.Ask, node.Bid) / total:P0}";
                    float labelY = top + (area.Height - 13f) / 2f;
                    RenderTarget.DrawText(node.Peak.ToString("N0"), rightFont,
                        new RectangleF(end - 94f, labelY, 48f, 13f), text, DrawTextOptions.Clip);
                    RenderTarget.DrawText(share, rightFont,
                        new RectangleF(end - 45f, labelY, 40f, 13f), askDominant ? ask : bid, DrawTextOptions.Clip);
                }
            }
        }

        private void UpdateAbsorptionOverlay(ChartControl chart, ChartScale scale, float rightBound)
        {
            if (State == State.Terminated || !ShowAtasAbsorptionBubbles || _atasAbsorptionStudy == null || ChartBars == null)
            {
                if (_absorptionDrawing != null)
                    using (_absorptionDrawing.Open()) { }
                return;
            }

            if (_absorptionOverlay == null)
            {
                if (!_absorptionOverlayQueued)
                {
                    _absorptionOverlayQueued = true;
                    _hudChart = chart;
                    chart.Dispatcher.InvokeAsync(() =>
                    {
                        _absorptionOverlayQueued = false;
                        if (State == State.Terminated || SkipPlaybackGraphics) return;
                        _absorptionDrawing = new DrawingGroup();
                        _absorptionOverlay = new System.Windows.Controls.Image
                        {
                            Source = new DrawingImage(_absorptionDrawing),
                            Stretch = System.Windows.Media.Stretch.None,
                            HorizontalAlignment = HorizontalAlignment.Left,
                            VerticalAlignment = VerticalAlignment.Top,
                            IsHitTestVisible = false
                        };
                        System.Windows.Controls.Panel.SetZIndex(_absorptionOverlay, 900);
                        UserControlCollection.Add(_absorptionOverlay);
                        ForceRefresh();
                    });
                }
                return;
            }

            if (!_absorptionOverlay.IsLoaded || chart.PresentationSource?.CompositionTarget == null) return;
            var fromPixels = chart.PresentationSource.CompositionTarget.TransformFromDevice;
            var origin = chart.TranslatePoint(new System.Windows.Point(), _absorptionOverlay);
            var firstPoint = Position(chart.CanvasLeft, ChartPanel.Y);
            var lastPoint = Position(rightBound, ChartPanel.Y + ChartPanel.H);
            if (lastPoint.X <= firstPoint.X || lastPoint.Y <= firstPoint.Y) return;

            var hits = new List<BarReview>();
            lock (_visualLock)
            {
                int last = ChartBars.ToIndex;
                for (int bar = Math.Max(ChartBars.FromIndex, _currentBarIdx - 2399); bar <= last; bar++)
                    if (_reviews.TryGetValue(bar, out var review) && (review.HeavyAsk > 0 || review.HeavyBid > 0))
                        hits.Add(review);
            }

            using (var draw = _absorptionDrawing.Open())
            {
                if (hits.Count == 0) return;
                draw.DrawRectangle(Brushes.Transparent, null,
                    new Rect(0, 0, Math.Max(1, lastPoint.X), Math.Max(1, lastPoint.Y)));
                draw.PushClip(new System.Windows.Media.RectangleGeometry(new Rect(firstPoint, lastPoint)));
                var bull = new System.Windows.Media.Pen(Brushes.SpringGreen, 1.2);
                var bear = new System.Windows.Media.Pen(Brushes.OrangeRed, 1.2);
                var fill = new SolidColorBrush(System.Windows.Media.Color.FromArgb(128, 18, 25, 36));
                foreach (var hit in hits)
                {
                    float x = chart.GetXByBarIndex(ChartBars, hit.Bar);
                    DrawBubble(hit.HeavyAsk, hit.HeavyAskTick, x, bear);
                    DrawBubble(hit.HeavyBid, hit.HeavyBidTick, x, bull);
                }
                draw.Pop();

                void DrawBubble(long volume, long tick, float x, System.Windows.Media.Pen edge)
                {
                    double price = tick * TickSize;
                    if (volume <= 0 || price < scale.MinValue || price > scale.MaxValue) return;
                    var center = Position(x, scale.GetYByValue(price));
                    string label = volume < 1000 ? volume.ToString() : $"{volume / 1000.0:0.#}K";
                    var text = new FormattedText(label, System.Globalization.CultureInfo.CurrentCulture,
                        FlowDirection.LeftToRight, AbsorptionTypeface, 10, Brushes.White, 1.0 / fromPixels.M22);
                    double radius = Math.Max(4 + text.Width / 2, Math.Min(20, 9 + Math.Sqrt(volume) * 0.42));
                    draw.DrawEllipse(fill, edge, center, radius, radius);
                    draw.DrawText(text, new System.Windows.Point(center.X - text.Width / 2, center.Y - text.Height / 2));
                }
            }

            System.Windows.Point Position(double x, double y)
            {
                var point = fromPixels.Transform(new System.Windows.Point(x, y));
                return new System.Windows.Point(point.X + origin.X, point.Y + origin.Y);
            }
        }

        private int GetVwapAnchorBar()
        {
            return VwapAnchor == ContextBrainVwapAnchor.NewYorkOpen ? _nyAnchorBar
                : VwapAnchor == ContextBrainVwapAnchor.LastChoch ? _chochAnchorBar
                : VwapAnchor == ContextBrainVwapAnchor.Manual ? _manualAnchorBar : -1;
        }

        private void DrawAnalyticalLevels(ChartControl chartControl, ChartScale chartScale, SharpDX.DirectWrite.TextFormat textFormat)
        {
            var bars = new List<BarReview>();
            BarReview anchor;
            int anchorBar = GetVwapAnchorBar();
            lock (_visualLock)
            {
                _reviews.TryGetValue(anchorBar, out anchor);
                for (int i = ChartBars.FromIndex; i <= ChartBars.ToIndex; i++)
                    if (_reviews.TryGetValue(i, out var bar)) bars.Add(bar);
            }

            using (var poc = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(229, 189, 103, 135)))
            using (var vwap = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(182, 162, 243, 200)))
            using (var up = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(97, 224, 191, 215)))
            using (var down = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(255, 145, 136, 220)))
            using (var dots = new StrokeStyle(RenderTarget.Factory, new StrokeStyleProperties { DashStyle = SharpDX.Direct2D1.DashStyle.Dot }))
            {
                BarReview previous = null;
                foreach (var bar in bars)
                {
                    float x = chartControl.GetXByBarIndex(ChartBars, bar.Bar);
                    if (previous != null)
                    {
                        float from = chartControl.GetXByBarIndex(ChartBars, previous.Bar);
                        if (ShowDevelopingPoc && bar.SessionStart == previous.SessionStart && previous.Poc > 0 && bar.Poc > 0)
                        {
                            float oldY = chartScale.GetYByValue(previous.Poc), newY = chartScale.GetYByValue(bar.Poc);
                            RenderTarget.DrawLine(new Vector2(from, oldY), new Vector2(x, oldY), poc, 1.1f, dots);
                            if (newY != oldY)
                                RenderTarget.DrawLine(new Vector2(x, oldY), new Vector2(x, newY), poc, 1.1f, dots);
                        }

                        if (anchor != null && previous.Bar >= anchorBar &&
                            previous.AccVolume > anchor.VolumeBefore && bar.AccVolume > anchor.VolumeBefore)
                        {
                            double a = (previous.AccPriceVolume - anchor.PriceVolumeBefore) / (previous.AccVolume - anchor.VolumeBefore);
                            double b = (bar.AccPriceVolume - anchor.PriceVolumeBefore) / (bar.AccVolume - anchor.VolumeBefore);
                            RenderTarget.DrawLine(new Vector2(from, chartScale.GetYByValue(a)), new Vector2(x, chartScale.GetYByValue(b)), vwap, 1.25f);
                        }
                    }

                    if (bar.Signal != 0 && DisplayMode == ContextBrainDisplayMode.Analysis)
                    {
                        float y = chartScale.GetYByValue(bar.Signal > 0 ? bar.Low : bar.High);
                        var brush = bar.Signal > 0 ? up : down;
                        RenderTarget.DrawText(bar.Signal > 0 ? "▲" : "▼", textFormat,
                            new RectangleF(x - 7f, y + (bar.Signal > 0 ? 24f : -32f), 14f, 13f), brush);
                    }
                    previous = bar;
                }
            }
        }

        private void DrawLiveDepthShading(ChartControl chart, ChartScale scale, float rightBound)
        {
            int liveBar = _currentBarIdx;
            if (State != State.Realtime || ChartBars == null || liveBar < ChartBars.FromIndex ||
                liveBar > ChartBars.ToIndex) return;

            float left = chart.GetXByBarIndex(ChartBars, liveBar) + 8f;
            if (rightBound <= left) return;

            using (var brush = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(192, 202, 218, 40)))
            {
                foreach (var row in _atasDomLadder)
                {
                    if (!row.IsMajorWall || row.Price < scale.MinValue || row.Price > scale.MaxValue) continue;
                    float y = scale.GetYByValue(row.Price);
                    RenderTarget.FillRectangle(new RectangleF(left, y - 1f, rightBound - left, 2f), brush);
                }
            }
        }

        private void DrawDomChanges(ChartScale chartScale, float rightEdge, SharpDX.DirectWrite.TextFormat format)
        {
            var review = _latestReview;
            var current = _snapshot;
            var depth = review?.Depth;
            if (depth == null || !current.HasLiveL2 ||
                (current.MarketTime - review.Time).TotalSeconds > 8) return;
            float x = rightEdge - Math.Max(45f, AtasDomMaxWidthPx) - 63f;
            using (var textBrush = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(173, 204, 230, 200)))
            {
                foreach (var marker in _atasDomLadder)
                {
                    if (Math.Abs(marker.Price - current.LastPrice) > 10 * TickSize ||
                        !depth.TryGetValue(ToTickKey(marker.Price), out var volumes)) continue;
                    long added = marker.IsBid ? volumes.BidAdded : volumes.AskAdded;
                    long reduced = marker.IsBid ? volumes.BidReduced : volumes.AskReduced;
                    if (added + reduced < AdaptiveWallFloor) continue;
                    float y = chartScale.GetYByValue(marker.Price);
                    RenderTarget.DrawText($"+{added}/−{reduced}", format, new RectangleF(x, y - 5f, 60f, 11f), textBrush, DrawTextOptions.Clip);
                }
            }
        }

        private void AttachReviewHandlers(ChartControl chartControl)
        {
            if (_chartHandlersAttached) return;
            chartControl.PreviewMouseLeftButtonDown += SetManualVwapAnchor;
            _chartHandlersAttached = true;
        }

        private void SetManualVwapAnchor(object sender, System.Windows.Input.MouseButtonEventArgs e)
        {
            var keys = System.Windows.Input.ModifierKeys.Control | System.Windows.Input.ModifierKeys.Shift;
            if (SkipPlaybackGraphics || VwapAnchor != ContextBrainVwapAnchor.Manual || System.Windows.Input.Keyboard.Modifiers != keys ||
                !(sender is ChartControl chart) || ChartBars == null || chart.PresentationSource == null) return;
            var point = e.GetPosition(chart);
            int x = ChartingExtensions.ConvertToHorizontalPixels(point.X, chart.PresentationSource);
            int y = ChartingExtensions.ConvertToVerticalPixels(point.Y, chart.PresentationSource);
            if (x < chart.CanvasLeft || x > chart.CanvasRight || y < ChartPanel.Y || y >= ChartPanel.Y + ChartPanel.H) return;
            int bar = ChartBars.GetBarIdxByX(chart, x);
            lock (_visualLock)
            {
                if (!_reviews.ContainsKey(bar)) return;
                _manualAnchorBar = bar;
            }
            ForceRefresh();
        }

        private void DrawStopProfileHistogram(ChartControl chartControl, ChartScale chartScale, SharpDX.DirectWrite.TextFormat microFmt)
        {
            Dictionary<long, long> buyCopy, sellCopy;
            lock (_visualLock)
            {
                if (_stopProfileBuy.Count == 0 && _stopProfileSell.Count == 0) return;
                buyCopy  = new Dictionary<long, long>(_stopProfileBuy);
                sellCopy = new Dictionary<long, long>(_stopProfileSell);
            }

            long maxVol = 1;
            foreach (var v in buyCopy.Values)  if (v > maxVol) maxVol = v;
            foreach (var v in sellCopy.Values) if (v > maxVol) maxVol = v;

            float leftEdge = (float)chartControl.CanvasLeft + 4f;
            float maxBarW  = 78f;

            using (var buyB  = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(255, 210, 65, 115)))
            using (var sellB = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(255, 120, 55, 115)))
            using (var lblB  = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(255, 225, 140, 200)))
            {
                foreach (var kvp in buyCopy)
                {
                    double px = FromTickKey(kvp.Key);
                    if (px < chartScale.MinValue || px > chartScale.MaxValue) continue;
                    float y = chartScale.GetYByValue(px);
                    float w = 8f + ((float)kvp.Value / maxVol) * (maxBarW - 8f);
                    RenderTarget.FillRectangle(new SharpDX.RectangleF(leftEdge, y - 2.5f, w, 5f), buyB);
                    if (kvp.Value >= maxVol * 0.7)
                        RenderTarget.DrawText($"S+{kvp.Value}", microFmt, new SharpDX.RectangleF(leftEdge + w + 3f, y - 6f, 45f, 12f), lblB);
                }

                foreach (var kvp in sellCopy)
                {
                    double px = FromTickKey(kvp.Key);
                    if (px < chartScale.MinValue || px > chartScale.MaxValue) continue;
                    float y = chartScale.GetYByValue(px);
                    float w = 8f + ((float)kvp.Value / maxVol) * (maxBarW - 8f);
                    RenderTarget.FillRectangle(new SharpDX.RectangleF(leftEdge, y - 2.5f, w, 5f), sellB);
                    if (kvp.Value >= maxVol * 0.7)
                        RenderTarget.DrawText($"S-{kvp.Value}", microFmt, new SharpDX.RectangleF(leftEdge + w + 3f, y - 6f, 45f, 12f), lblB);
                }
            }
        }

        private void DrawAtasFullDomLadder(ChartScale chartScale, float rightEdge, SharpDX.DirectWrite.TextFormat rightFmt)
        {
            var ladder = _atasDomLadder;
            if (ladder == null || ladder.Count == 0) return;

            float maxLen   = Math.Max(45f, AtasDomMaxWidthPx);
            float railX    = rightEdge - maxLen - 2f;
            float panelTop = (float)ChartPanel.Y, panelH = (float)ChartPanel.H;
            float pxPerTk  = Math.Abs(chartScale.GetYByValue(chartScale.MinValue) - chartScale.GetYByValue(chartScale.MinValue + TickSize));
            float thinH    = Math.Max(1.6f, Math.Min(4.5f, pxPerTk * 0.78f));
            float wallH    = Math.Max(3.4f, Math.Min(7.5f, pxPerTk * 1.15f));

            using (var railBg    = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(8, 12, 18, 112)))
            using (var railLine  = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(65, 85, 115, 75)))
            using (var bidFaint  = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(30, 185, 130, 75)))
            using (var bidMed    = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(32, 225, 150, 148)))
            using (var bidWall   = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(75, 255, 195, 232)))
            using (var askFaint  = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(215, 65, 92, 75)))
            using (var askMed    = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(245, 82, 108, 148)))
            using (var askWall   = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(255, 185, 95, 232)))
            using (var bidTxt    = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(175, 255, 220, 245)))
            using (var askTxt    = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(255, 205, 175, 245)))
            using (var mutedTxt  = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(160, 175, 195, 180)))
            using (var targetDot = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(255, 225, 75, 245)))
            {
                RenderTarget.FillRectangle(new SharpDX.RectangleF(railX, panelTop, maxLen + 2f, panelH), railBg);
                RenderTarget.DrawLine(new SharpDX.Vector2(railX, panelTop), new SharpDX.Vector2(railX, panelTop + panelH), railLine, 0.8f);

                var labelCands = new List<Tuple<float, long, bool, float, bool>>();

                for (int i = 0; i < ladder.Count; i++)
                {
                    DomLadderVisual d = ladder[i];
                    if (d.Price < chartScale.MinValue || d.Price > chartScale.MaxValue) continue;

                    float y      = chartScale.GetYByValue(d.Price);
                    float barLen = 5f + (d.NormWidth * (maxLen - 8f));
                    float barH   = d.IsMajorWall ? wallH : thinH;
                    var barBrush = d.IsBid
                        ? (d.IsMajorWall ? bidWall : (d.NormWidth >= 0.35f ? bidMed : bidFaint))
                        : (d.IsMajorWall ? askWall : (d.NormWidth >= 0.35f ? askMed : askFaint));

                    RenderTarget.FillRectangle(new SharpDX.RectangleF(rightEdge - barLen, y - barH * 0.5f, barLen, barH), barBrush);
                    if (d.IsPrimaryTarget)
                        RenderTarget.FillEllipse(new SharpDX.Direct2D1.Ellipse(new SharpDX.Vector2(rightEdge - barLen - 4f, y), 2.8f, 2.8f), targetDot);

                    if (d.IsMajorWall || d.NormWidth >= 0.42f)
                        labelCands.Add(Tuple.Create(y, d.Size, d.IsBid, barLen, d.IsMajorWall));
                }

                var drawnYs = new List<float>(32);
                foreach (var c in labelCands.OrderByDescending(x => x.Item2))
                {
                    if (drawnYs.Any(dy => Math.Abs(dy - c.Item1) < 12.5f)) continue;
                    drawnYs.Add(c.Item1);
                    float tx = Math.Max(railX - 28f, rightEdge - c.Item4 - 36f);
                    RenderTarget.DrawText($"{c.Item2}", rightFmt, new SharpDX.RectangleF(tx, c.Item1 - 6.5f, 32f, 13f), c.Item5 ? (c.Item3 ? bidTxt : askTxt) : mutedTxt);
                }
            }
        }

        private void DrawRetest50Zones(ChartControl chartControl, ChartScale chartScale, float rightBound, SharpDX.DirectWrite.TextFormat microFmt)
        {
            List<Retest50Zone> zonesCopy;
            lock (_visualLock) zonesCopy = new List<Retest50Zone>(_retest50Zones);
            if (zonesCopy.Count == 0) return;

            int fromIdx = ChartBars.FromIndex, toIdx = ChartBars.ToIndex, totalBars = ChartBars.Count;
            float leftCanv = (float)chartControl.CanvasLeft;

            using (var dashStyle = new SharpDX.Direct2D1.StrokeStyle(RenderTarget.Factory, new SharpDX.Direct2D1.StrokeStyleProperties { DashStyle = SharpDX.Direct2D1.DashStyle.Dash }))
            {
                foreach (Retest50Zone r in zonesCopy)
                {
                    int endIdx = r.IsFrozen ? r.EndBarIdx : Math.Max(r.EndBarIdx, toIdx);
                    if (endIdx < fromIdx || r.StartBarIdx > toIdx || r.ZoneBottom > chartScale.MaxValue || r.ZoneTop < chartScale.MinValue) continue;

                    float x1 = r.StartBarIdx < fromIdx ? leftCanv : chartControl.GetXByBarIndex(ChartBars, Math.Max(0, Math.Min(totalBars - 1, r.StartBarIdx)));
                    float x2 = r.IsFrozen ? (r.EndBarIdx > toIdx ? rightBound : chartControl.GetXByBarIndex(ChartBars, Math.Max(0, Math.Min(totalBars - 1, r.EndBarIdx)))) : Math.Min(rightBound - 8f, x1 + 190f);
                    if (x2 <= x1 + 6f) x2 = x1 + 26f;

                    float yTop = chartScale.GetYByValue(r.ZoneTop), yBot = chartScale.GetYByValue(r.ZoneBottom), yMid = chartScale.GetYByValue(r.Mid50Price);
                    int fillA = r.IsFrozen ? (r.IsTapped ? 18 : 10) : 24, lineA = r.IsFrozen ? (r.IsTapped ? 165 : 65) : 215;

                    using (var fb = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, r.IsBull ? new SharpDX.Color(65, 185, 255, fillA) : new SharpDX.Color(255, 130, 75, fillA)))
                    using (var lb = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, r.IsBull ? new SharpDX.Color(95, 215, 255, lineA) : new SharpDX.Color(255, 155, 90, lineA)))
                    {
                        RenderTarget.FillRectangle(new SharpDX.RectangleF(x1, yTop, x2 - x1, Math.Max(4f, yBot - yTop)), fb);
                        RenderTarget.DrawLine(new SharpDX.Vector2(x1, yMid), new SharpDX.Vector2(x2, yMid), lb, 1.2f, dashStyle);
                        if (!r.IsFrozen && x2 - x1 >= 36f)
                            RenderTarget.DrawText($"50% {r.Mid50Price:0.00}", microFmt, new SharpDX.RectangleF(x2 - 66f, yMid - 12f, 68f, 12f), lb);
                    }
                }
            }
        }

        private void DrawPersistentZones(ChartControl chartControl, ChartScale chartScale, float rightBound, SharpDX.DirectWrite.TextFormat microFmt)
        {
            int fromIdx = ChartBars.FromIndex, toIdx = ChartBars.ToIndex, totalBars = ChartBars.Count;
            List<PersistentZone> zonesCopy;
            lock (_visualLock)
                zonesCopy = _closedSaturationZones.Where(z => z.EndBarIdx >= fromIdx && z.StartBarIdx <= toIdx)
                    .Concat(_saturationZones).ToList();
            if (zonesCopy.Count == 0) return;

            float leftCanv = (float)chartControl.CanvasLeft;

            foreach (PersistentZone z in zonesCopy)
            {
                int endIdx = z.IsFilled ? z.EndBarIdx : Math.Max(z.EndBarIdx, toIdx);
                if (endIdx < fromIdx || z.StartBarIdx > toIdx || z.BottomPrice > chartScale.MaxValue || z.TopPrice < chartScale.MinValue) continue;

                float x1 = z.StartBarIdx < fromIdx ? leftCanv : chartControl.GetXByBarIndex(ChartBars, Math.Max(0, Math.Min(totalBars - 1, z.StartBarIdx)));
                float x2 = z.IsFilled && z.EndBarIdx <= toIdx
                    ? Math.Min(rightBound, chartControl.GetXByBarIndex(ChartBars, Math.Min(totalBars - 1, z.EndBarIdx)))
                    : rightBound;
                if (x2 <= x1) continue;

                float yTop = chartScale.GetYByValue(z.TopPrice), h = Math.Max(6f, chartScale.GetYByValue(z.BottomPrice) - yTop);
                int fA = z.IsIceberg ? 26 : 18;
                int bA = 155;

                SharpDX.Color fCol = z.IsIceberg ? (z.IsBull ? new SharpDX.Color(0, 210, 255, fA) : new SharpDX.Color(235, 70, 225, fA))
                                                 : (z.IsBull ? new SharpDX.Color(35, 220, 130, fA) : new SharpDX.Color(245, 70, 95, fA));
                SharpDX.Color bCol = z.IsIceberg ? (z.IsBull ? new SharpDX.Color(0, 225, 255, bA) : new SharpDX.Color(245, 90, 235, bA))
                                                 : (z.IsBull ? new SharpDX.Color(45, 235, 145, bA) : new SharpDX.Color(255, 85, 110, bA));

                using (var fb = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, fCol))
                using (var bb = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, bCol))
                {
                    var rect = new SharpDX.RectangleF(x1, yTop, x2 - x1, h);
                    RenderTarget.FillRectangle(rect, fb);
                    RenderTarget.DrawRectangle(rect, bb, 1.0f);
                    bool showLabel = DisplayMode == ContextBrainDisplayMode.Analysis || !z.IsFilled;
                    if (showLabel && x2 - x1 >= 52f && h >= 10f)
                        RenderTarget.DrawText($"{z.BaseLabel} • {(z.IsFilled ? "CLOSED" : z.HoldBar >= 0 ? "HELD" : z.FirstTouchBar >= 0 ? "TESTED" : "FRESH")}", microFmt, new SharpDX.RectangleF(x1 + 5f, yTop + 1f, Math.Min(98f, x2 - x1 - 5f), 12f), bb, DrawTextOptions.Clip);
                    DrawZoneMilestones(chartControl, chartScale, z.FirstTouchBar, z.HoldBar, (z.TopPrice + z.BottomPrice) * 0.5, x2, bb);
                }
            }
        }

        private void DrawStackedImbalanceZones(ChartControl chartControl, ChartScale chartScale, float rightBound)
        {
            int first = ChartBars.FromIndex, last = ChartBars.ToIndex;
            int cutoff = StackedImbalanceLookbackBars > 0 ? last - StackedImbalanceLookbackBars + 1 : 0;
            var zones = new List<StackedImbalanceZone>();
            lock (_visualLock)
            {
                AddVisibleZones(_closedImbalanceZones, StackedImbalanceCompletedLimit, completed: true);
                AddVisibleZones(_activeImbalanceZones, StackedImbalanceActiveLimit, completed: false);
            }
            if (zones.Count == 0) return;

            bool shaded = StackedImbalanceStyle == ContextBrainImbalanceStyle.ShadedBand;
            int alpha = (shaded ? 90 : 255) * StackedImbalanceOpacity / 100;
            using (var bull = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(42, 216, 255, alpha)))
            using (var bear = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(255, 152, 76, alpha)))
            using (var dash = new StrokeStyle(RenderTarget.Factory, new StrokeStyleProperties { DashStyle = SharpDX.Direct2D1.DashStyle.DashDot }))
            {
                foreach (var zone in zones)
                {
                    float left = zone.StartBarIdx < first ? (float)chartControl.CanvasLeft
                        : chartControl.GetXByBarIndex(ChartBars, zone.StartBarIdx);
                    float right = zone.EndBarIdx >= 0 && zone.EndBarIdx <= last
                        ? Math.Min(rightBound, chartControl.GetXByBarIndex(ChartBars, zone.EndBarIdx))
                        : rightBound;
                    if (right <= left) continue;

                    var brush = zone.IsBull ? bull : bear;
                    double center = (zone.TopPrice + zone.BottomPrice) * 0.5;
                    float top = chartScale.GetYByValue(zone.TopPrice), bottom = chartScale.GetYByValue(zone.BottomPrice);
                    if (shaded)
                        RenderTarget.FillRectangle(new RectangleF(left, top, right - left, Math.Max(1f, bottom - top)), brush);
                    else if (StackedImbalanceStyle == ContextBrainImbalanceStyle.BoundaryLines)
                    {
                        RenderTarget.DrawLine(new Vector2(left, top), new Vector2(right, top), brush, 1f, dash);
                        RenderTarget.DrawLine(new Vector2(left, bottom), new Vector2(right, bottom), brush, 1f, dash);
                    }
                    else
                    {
                        float y = chartScale.GetYByValue(center);
                        RenderTarget.DrawLine(new Vector2(left, y), new Vector2(right, y), brush, 1f, dash);
                    }

                    if (ShowStackedImbalanceMilestones)
                        DrawZoneMilestones(chartControl, chartScale, zone.FirstTouchBar, zone.HoldBar, center, right, brush);
                }
            }

            void AddVisibleZones(List<StackedImbalanceZone> source, int limit, bool completed)
            {
                int bulls = 0, bears = 0;
                for (int i = source.Count - 1; i >= 0 && (bulls < limit || bears < limit); i--)
                {
                    var zone = source[i];
                    int relevantBar = completed ? zone.EndBarIdx : zone.StartBarIdx;
                    if (relevantBar < cutoff) break;
                    if (zone.StartBarIdx > last || (completed && zone.EndBarIdx < first)) continue;
                    if (zone.TopPrice < chartScale.MinValue || zone.BottomPrice > chartScale.MaxValue) continue;
                    if (StackedImbalanceStyle == ContextBrainImbalanceStyle.CenterLine)
                    {
                        double center = (zone.TopPrice + zone.BottomPrice) * 0.5;
                        if (center < chartScale.MinValue || center > chartScale.MaxValue) continue;
                    }
                    if (zone.IsBull ? bulls >= limit : bears >= limit) continue;

                    zones.Add(zone);
                    if (zone.IsBull) bulls++;
                    else bears++;
                }
            }
        }

        private void DrawZoneMilestones(ChartControl chartControl, ChartScale chartScale, int touchBar, int holdBar,
            double price, float right, SharpDX.Direct2D1.SolidColorBrush brush)
        {
            float y = chartScale.GetYByValue(price);
            if (touchBar >= ChartBars.FromIndex && touchBar <= ChartBars.ToIndex)
            {
                float x = chartControl.GetXByBarIndex(ChartBars, touchBar);
                if (x < right)
                    RenderTarget.DrawEllipse(new SharpDX.Direct2D1.Ellipse(new Vector2(x, y), 3f, 3f), brush, 1f);
            }
            if (holdBar >= ChartBars.FromIndex && holdBar <= ChartBars.ToIndex)
            {
                float x = chartControl.GetXByBarIndex(ChartBars, holdBar);
                if (x < right)
                    RenderTarget.FillEllipse(new SharpDX.Direct2D1.Ellipse(new Vector2(x, y), 2f, 2f), brush);
            }
        }

        private void DrawSessionVolumeProfiles(ChartControl chartControl, ChartScale chartScale, float rightBound,
            SharpDX.DirectWrite.TextFormat labelFormat)
        {
            int first = ChartBars.FromIndex, last = ChartBars.ToIndex;
            List<SessionVolumeProfile> profiles;
            lock (_visualLock)
            {
                profiles = _closedVolumeProfiles.Where(p => p.EndBar >= first && p.StartBar <= last).ToList();
                if (_currentVolumeProfile != null && _currentVolumeProfile.EndBar >= first && _currentVolumeProfile.StartBar <= last)
                    profiles.Add(_currentVolumeProfile);
            }

            float tickHeight = Math.Abs(chartScale.GetYByValue(chartScale.MinValue + TickSize)
                - chartScale.GetYByValue(chartScale.MinValue));
            int ticksPerRow = Math.Max(1, (int)Math.Ceiling(3f / Math.Max(0.01f, tickHeight)));
            bool analysis = DisplayMode == ContextBrainDisplayMode.Analysis;
            using (var outside = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(108, 127, 153, 40)))
            using (var value = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(92, 155, 220, 82)))
            using (var poc = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(255, 207, 91, 150)))
            using (var buy = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(73, 203, 162, 102)))
            using (var sell = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(233, 108, 115, 102)))
            {
                foreach (var profile in profiles)
                {
                    if (profile.Volume.Length == 0) continue;
                    float origin = profile.StartBar < first ? (float)chartControl.CanvasLeft
                        : chartControl.GetXByBarIndex(ChartBars, profile.StartBar);
                    float end = Math.Min(rightBound, chartControl.GetXByBarIndex(ChartBars, Math.Min(last, profile.EndBar)));
                    float width = Math.Min(analysis ? 88f : 55f, (end - origin) * 0.24f);
                    if (width < 12f) continue;
                    var rows = profile.Volume.GroupBy(v => v.Key / ticksPerRow)
                        .Select(g => new { Key = g.Key, Volume = g.Sum(v => v.Value),
                            Delta = ShowSessionDeltaProfile || analysis ? g.Sum(v => profile.Delta.TryGetValue(v.Key, out long delta) ? delta : 0) : 0 }).ToArray();
                    long max = rows.Max(r => r.Volume);
                    if (max <= 0) continue;
                    long pocRow = ToTickKey(profile.Poc) / ticksPerRow;
                    long peakDelta = rows.Max(r => Math.Abs(r.Delta));
                    float deltaOrigin = origin + (ShowSessionVolumeProfiles ? width + 4f : 0f);
                    foreach (var row in rows)
                    {
                        double price = FromTickKey(row.Key * ticksPerRow);
                        if (price < chartScale.MinValue - ticksPerRow * TickSize || price > chartScale.MaxValue) continue;
                        float y = chartScale.GetYByValue(price + ticksPerRow * TickSize);
                        float h = Math.Max(1f, chartScale.GetYByValue(price) - y - 1f);
                        float w = width * row.Volume / max;
                        var brush = row.Key == pocRow ? poc : price >= profile.Val && price <= profile.Vah ? value : outside;
                        if (ShowSessionVolumeProfiles)
                            RenderTarget.FillRectangle(new RectangleF(origin, y, w, h), brush);
                        if (ShowSessionDeltaProfile && row.Delta != 0 && peakDelta > 0)
                        {
                            float d = width * Math.Abs(row.Delta) / peakDelta;
                            RenderTarget.FillRectangle(new RectangleF(deltaOrigin, y, Math.Max(1f, d), h), row.Delta > 0 ? buy : sell);
                        }
                        else if (ShowSessionVolumeProfiles && !ShowSessionDeltaProfile && analysis && row.Delta != 0)
                        {
                            float d = w * Math.Min(1f, (float)Math.Abs(row.Delta) / row.Volume);
                            RenderTarget.FillRectangle(new RectangleF(origin + w - d, y, d, h), row.Delta > 0 ? buy : sell);
                        }
                    }
                    if (ShowSessionVolumeProfiles && !ShowSessionDeltaProfile && analysis && profile.Poc >= chartScale.MinValue && profile.Poc <= chartScale.MaxValue)
                        RenderTarget.DrawText("POC", labelFormat, new RectangleF(origin + width + 2, chartScale.GetYByValue(profile.Poc) - 6, 40, 12), poc);
                }
            }
        }

        private string[] ParseMtfList(string csv, string fallback)
        {
            string raw = string.IsNullOrWhiteSpace(csv) ? fallback : csv;
            return raw.Split(new[] { ',', ';', ' ' }, StringSplitOptions.RemoveEmptyEntries)
                .Select(s => s.Trim())
                .Where(s => s.Length > 0)
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToArray();
        }

        private string GetMtfBucketId(string tf, DateTime nyTime)
        {
            DateTime tradeDate = nyTime.Hour >= 18 ? nyTime.Date.AddDays(1) : nyTime.Date;
            string td = tradeDate.ToString("yyyy-MM-dd");
            string cal = nyTime.ToString("yyyy-MM-dd");
            switch (tf.ToUpperInvariant())
            {
                case "15M":
                    return "15m_" + cal + "_" + nyTime.Hour.ToString("00") + ((nyTime.Minute / 15) * 15).ToString("00");
                case "30M":
                    return "30m_" + cal + "_" + nyTime.Hour.ToString("00") + ((nyTime.Minute / 30) * 30).ToString("00");
                case "1H":
                    return "1h_" + cal + "_" + nyTime.Hour.ToString("00");
                case "4H":
                    return "4h_" + cal + "_" + ((nyTime.Hour / 4) * 4).ToString("00");
                case "ETH":
                {
                    int mins = nyTime.Hour * 60 + nyTime.Minute;
                    bool isEth = mins >= 18 * 60 || mins < 9 * 60 + 30;
                    return isEth ? ("ETH_" + td) : null;
                }
                case "RTH":
                {
                    int mins = nyTime.Hour * 60 + nyTime.Minute;
                    bool isRth = mins >= 9 * 60 + 30 && mins < 17 * 60;
                    return isRth ? ("RTH_" + td) : null;
                }
                case "SESSION":
                    return "SESSION_" + td;
                default:
                    return null;
            }
        }

        private void ComputeBucketVa(Dictionary<long, long> vol, Dictionary<long, long> delta,
            out double poc, out double vah, out double val, out long totalVol, out long netDelta)
        {
            poc = 0; vah = 0; val = 0; totalVol = 0; netDelta = 0;
            if (vol == null || vol.Count == 0) return;
            var sortedKeys = vol.Keys.OrderBy(k => k).ToList();
            long maxVol = -1, pocKey = sortedKeys[0];
            int pocIdx = 0;
            for (int i = 0; i < sortedKeys.Count; i++)
            {
                long k = sortedKeys[i], v = vol[k];
                totalVol += v;
                if (delta != null && delta.TryGetValue(k, out long d)) netDelta += d;
                if (v > maxVol) { maxVol = v; pocKey = k; pocIdx = i; }
            }
            poc = FromTickKey(pocKey);
            double targetVaVol = totalVol * (ValueAreaPercent / 100.0);
            long accumVol = maxVol;
            int lowIdx = pocIdx, highIdx = pocIdx;
            while (accumVol < targetVaVol && (lowIdx > 0 || highIdx < sortedKeys.Count - 1))
            {
                long dn = (lowIdx > 0 ? vol[sortedKeys[lowIdx - 1]] : 0) + (lowIdx > 1 ? vol[sortedKeys[lowIdx - 2]] : 0);
                long up = (highIdx < sortedKeys.Count - 1 ? vol[sortedKeys[highIdx + 1]] : 0) + (highIdx < sortedKeys.Count - 2 ? vol[sortedKeys[highIdx + 2]] : 0);
                if (up >= dn && highIdx < sortedKeys.Count - 1) accumVol += vol[sortedKeys[++highIdx]];
                else if (lowIdx > 0) accumVol += vol[sortedKeys[--lowIdx]];
                else break;
            }
            val = FromTickKey(sortedKeys[lowIdx]);
            vah = FromTickKey(sortedKeys[highIdx]);
        }

        private MtfProfileBucket SnapshotMtfBucket(MtfActiveBucket b, bool isDeveloping)
        {
            return new MtfProfileBucket
            {
                Tf = b.Tf,
                BucketId = b.BucketId,
                StartBar = b.StartBar,
                EndBar = b.EndBar,
                StartMs = b.StartMs,
                EndMs = b.EndMs,
                IsDeveloping = isDeveloping,
                Poc = b.Poc,
                Vah = b.Vah,
                Val = b.Val,
                TotalVolume = b.TotalVolume,
                NetDelta = b.NetDelta,
                Volume = b.Vol.OrderBy(kv => kv.Key).ToArray(),
                Delta = new Dictionary<long, long>(b.Delta)
            };
        }

        private void UpdateMultiTfProfiles(DateTime nyTime, long epochMs, long lowKey, long[] barAsk, long[] barBid, bool isSessionStart)
        {
            string[] tfs = ParseMtfList(MultiTfTimeframes, "15m,30m,1h,4h,ETH,RTH,SESSION");
            lock (_visualLock)
            {
                // 1. Update causal Virgin POC mitigation BEFORE archiving any newly closed bucket from this bar transition
                for (int i = 0; i < _mtfVirginPocs.Count; i++)
                {
                    var vp = _mtfVirginPocs[i];
                    if (!vp.IsVirgin) continue;
                    if (CurrentBar > vp.StartBar && Low[0] <= vp.Price && High[0] >= vp.Price)
                    {
                        vp.IsVirgin = false;
                        vp.FilledBar = CurrentBar;
                    }
                }

                // 2. Process each requested timeframe
                for (int t = 0; t < tfs.Length; t++)
                {
                    string tf = tfs[t];
                    string bucketId = GetMtfBucketId(tf, nyTime);
                    _mtfActiveBuckets.TryGetValue(tf, out var active);

                    bool shouldClose = active != null && (bucketId == null || !string.Equals(active.BucketId, bucketId, StringComparison.Ordinal) || (isSessionStart && string.Equals(tf, "SESSION", StringComparison.OrdinalIgnoreCase)));
                    if (shouldClose)
                    {
                        if (active.Vol.Count > 0)
                        {
                            ComputeBucketVa(active.Vol, active.Delta, out active.Poc, out active.Vah, out active.Val, out active.TotalVolume, out active.NetDelta);
                            _mtfClosedProfiles.Add(SnapshotMtfBucket(active, false));
                            if (active.Poc > 0)
                            {
                                bool filledNow = Low[0] <= active.Poc && High[0] >= active.Poc;
                                _mtfVirginPocs.Add(new MtfVirginPoc
                                {
                                    Tf = active.Tf,
                                    BucketId = active.BucketId,
                                    Price = active.Poc,
                                    StartBar = active.EndBar,
                                    FilledBar = filledNow ? CurrentBar : -1,
                                    IsVirgin = !filledNow
                                });
                            }
                        }
                        _mtfActiveBuckets.Remove(tf);
                        active = null;
                    }

                    if (bucketId == null) continue;

                    if (active == null)
                    {
                        active = new MtfActiveBucket
                        {
                            Tf = tf,
                            BucketId = bucketId,
                            StartBar = CurrentBar,
                            EndBar = CurrentBar,
                            StartMs = epochMs,
                            EndMs = epochMs
                        };
                        _mtfActiveBuckets[tf] = active;
                    }

                    active.EndBar = CurrentBar;
                    active.EndMs = epochMs;

                    for (int i = 0; i < barAsk.Length; i++)
                    {
                        long aVol = barAsk[i];
                        long bVol = barBid[i];
                        long tVol = aVol + bVol;
                        if (tVol <= 0) continue;
                        long k = lowKey + i;
                        active.Vol.TryGetValue(k, out long prevV);
                        active.Vol[k] = prevV + tVol;
                        active.Delta.TryGetValue(k, out long prevD);
                        active.Delta[k] = prevD + (aVol - bVol);
                    }

                    ComputeBucketVa(active.Vol, active.Delta, out active.Poc, out active.Vah, out active.Val, out active.TotalVolume, out active.NetDelta);
                }
            }
        }

        private void EvaluateMultiTfProfileScoring(BarReview review, BarReview previous,
            ref DeepEffortsEngine.ContextZones bull, ref DeepEffortsEngine.ContextZones bear)
        {
            if (review == null || previous == null) return;
            var scoringTfs = new HashSet<string>(ParseMtfList(MultiTfScoringTimeframes, "30m,1h,4h,ETH,RTH"), StringComparer.OrdinalIgnoreCase);
            double prox = Math.Max(1, MultiTfProximityTicks) * TickSize;
            var bullHits = new List<string>();
            var bearHits = new List<string>();
            var seenBull = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var seenBear = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            void TestLevel(string tf, string kind, double level, DeepEffortsEngine.ContextZones zoneFlag)
            {
                if (!(level > 0)) return;
                bool touchedOrNear = (review.Low <= level + prox && review.High >= level - prox);
                if (!touchedOrNear) return;
                string tag = tf + ":" + kind;
                if (review.Close >= level && (previous.Close >= level - prox || review.Close > Open[0]) && review.Low <= level + prox)
                {
                    bull |= zoneFlag;
                    if (seenBull.Add(tag)) bullHits.Add(tag);
                }
                if (review.Close <= level && (previous.Close <= level + prox || review.Close < Open[0]) && review.High >= level - prox)
                {
                    bear |= zoneFlag;
                    if (seenBear.Add(tag)) bearHits.Add(tag);
                }
            }

            lock (_visualLock)
            {
                // Active developing buckets (only when they have at least 2 bars of history so not purely self-referential)
                foreach (var kv in _mtfActiveBuckets)
                {
                    var b = kv.Value;
                    if (!scoringTfs.Contains(b.Tf) || b.EndBar <= b.StartBar) continue;
                    TestLevel(b.Tf, "POC", b.Poc, DeepEffortsEngine.ContextZones.ProfilePoc);
                    TestLevel(b.Tf, "VAH", b.Vah, DeepEffortsEngine.ContextZones.ProfileVah);
                    TestLevel(b.Tf, "VAL", b.Val, DeepEffortsEngine.ContextZones.ProfileVal);
                }

                // Most recent closed bucket per scoring TF
                var latestClosedByTf = new Dictionary<string, MtfProfileBucket>(StringComparer.OrdinalIgnoreCase);
                for (int i = _mtfClosedProfiles.Count - 1; i >= 0; i--)
                {
                    var cp = _mtfClosedProfiles[i];
                    if (scoringTfs.Contains(cp.Tf) && !latestClosedByTf.ContainsKey(cp.Tf))
                        latestClosedByTf[cp.Tf] = cp;
                }
                foreach (var cp in latestClosedByTf.Values)
                {
                    TestLevel(cp.Tf, "pPOC", cp.Poc, DeepEffortsEngine.ContextZones.ProfilePoc);
                    TestLevel(cp.Tf, "pVAH", cp.Vah, DeepEffortsEngine.ContextZones.ProfileVah);
                    TestLevel(cp.Tf, "pVAL", cp.Val, DeepEffortsEngine.ContextZones.ProfileVal);
                }

                // Unfilled or just-filled Virgin POCs
                for (int i = 0; i < _mtfVirginPocs.Count; i++)
                {
                    var vp = _mtfVirginPocs[i];
                    if (!scoringTfs.Contains(vp.Tf)) continue;
                    if (vp.IsVirgin || vp.FilledBar == CurrentBar)
                        TestLevel(vp.Tf, "vPOC", vp.Price, DeepEffortsEngine.ContextZones.ProfilePoc);
                }
            }

            review.MtfBullHits = bullHits.Count > 0 ? string.Join(",", bullHits) : null;
            review.MtfBearHits = bearHits.Count > 0 ? string.Join(",", bearHits) : null;
            review.MtfScoreDelta = bullHits.Count - bearHits.Count;
        }

        private SharpDX.Color GetMtfColor(string tf, byte alpha)
        {
            switch ((tf ?? "").ToUpperInvariant())
            {
                case "15M": return new SharpDX.Color((byte)56, (byte)189, (byte)248, alpha);
                case "30M": return new SharpDX.Color((byte)45, (byte)212, (byte)191, alpha);
                case "1H": return new SharpDX.Color((byte)129, (byte)140, (byte)248, alpha);
                case "4H": return new SharpDX.Color((byte)245, (byte)158, (byte)11, alpha);
                case "ETH": return new SharpDX.Color((byte)96, (byte)165, (byte)250, alpha);
                case "RTH": return new SharpDX.Color((byte)255, (byte)209, (byte)102, alpha);
                default: return new SharpDX.Color((byte)255, (byte)209, (byte)102, alpha);
            }
        }

        private void DrawMultiTfVolumeProfiles(ChartControl chartControl, ChartScale chartScale, float rightBound,
            SharpDX.DirectWrite.TextFormat labelFormat)
        {
            int first = ChartBars.FromIndex, last = ChartBars.ToIndex;
            List<MtfProfileBucket> buckets = new List<MtfProfileBucket>();
            List<MtfVirginPoc> vpocs;
            lock (_visualLock)
            {
                for (int i = 0; i < _mtfClosedProfiles.Count; i++)
                {
                    var p = _mtfClosedProfiles[i];
                    if (p.EndBar >= first && p.StartBar <= last) buckets.Add(p);
                }
                foreach (var kv in _mtfActiveBuckets)
                {
                    var a = kv.Value;
                    if (a.Vol.Count > 0 && a.EndBar >= first && a.StartBar <= last)
                        buckets.Add(SnapshotMtfBucket(a, true));
                }
                vpocs = _mtfVirginPocs.Where(v => v.StartBar <= last && (v.IsVirgin || v.FilledBar >= first)).ToList();
            }

            if (buckets.Count == 0 && vpocs.Count == 0) return;

            float tickHeight = Math.Abs(chartScale.GetYByValue(chartScale.MinValue + TickSize) - chartScale.GetYByValue(chartScale.MinValue));
            int ticksPerRow = Math.Max(1, (int)Math.Ceiling(3f / Math.Max(0.01f, tickHeight)));
            var tfOrder = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase)
            {
                ["SESSION"] = 0, ["4H"] = 1, ["ETH"] = 2, ["RTH"] = 3, ["1H"] = 4, ["30M"] = 5, ["15M"] = 6
            };
            buckets.Sort((a, b) => (tfOrder.TryGetValue(a.Tf, out int oa) ? oa : 9).CompareTo(tfOrder.TryGetValue(b.Tf, out int ob) ? ob : 9));

            using (var buyBrush = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(73, 203, 162, 110)))
            using (var sellBrush = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(233, 108, 115, 110)))
            using (var dashStyle = new SharpDX.Direct2D1.StrokeStyle(RenderTarget.Factory, new SharpDX.Direct2D1.StrokeStyleProperties { DashStyle = SharpDX.Direct2D1.DashStyle.Dash }))
            {
                foreach (var p in buckets)
                {
                    if (p.Volume == null || p.Volume.Length == 0) continue;
                    bool isSessionRightRail = string.Equals(p.Tf, "SESSION", StringComparison.OrdinalIgnoreCase);
                    if (isSessionRightRail && !p.IsDeveloping) continue;

                    var rows = p.Volume.GroupBy(v => v.Key / ticksPerRow)
                        .Select(g => new
                        {
                            Key = g.Key,
                            Volume = g.Sum(v => v.Value),
                            Delta = g.Sum(v => p.Delta != null && p.Delta.TryGetValue(v.Key, out long d) ? d : 0)
                        }).ToArray();
                    long maxVol = rows.Max(r => r.Volume);
                    if (maxVol <= 0) continue;
                    long peakDelta = rows.Max(r => Math.Abs(r.Delta));

                    using (var baseBrush = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, GetMtfColor(p.Tf, 46)))
                    using (var vaBrush = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, GetMtfColor(p.Tf, 92)))
                    using (var pocBrush = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, GetMtfColor(p.Tf, 210)))
                    {
                        if (isSessionRightRail)
                        {
                            float railWidth = 68f;
                            float railRight = rightBound - 6f;
                            foreach (var row in rows)
                            {
                                double price = FromTickKey(row.Key * ticksPerRow);
                                if (price < chartScale.MinValue - ticksPerRow * TickSize || price > chartScale.MaxValue) continue;
                                float y = chartScale.GetYByValue(price + ticksPerRow * TickSize);
                                float h = Math.Max(1f, chartScale.GetYByValue(price) - y - 1f);
                                float w = railWidth * row.Volume / maxVol;
                                bool inVa = price >= p.Val && price <= p.Vah;
                                RenderTarget.FillRectangle(new RectangleF(railRight - w, y, w, h), inVa ? vaBrush : baseBrush);
                                if (ShowSessionDeltaProfile && row.Delta != 0 && peakDelta > 0)
                                {
                                    float dw = (railWidth * 0.45f) * Math.Abs(row.Delta) / peakDelta;
                                    RenderTarget.FillRectangle(new RectangleF(railRight - dw, y, Math.Max(1f, dw), h), row.Delta > 0 ? buyBrush : sellBrush);
                                }
                            }
                            if (p.Poc >= chartScale.MinValue && p.Poc <= chartScale.MaxValue)
                            {
                                float py = chartScale.GetYByValue(p.Poc);
                                RenderTarget.DrawLine(new Vector2(railRight - railWidth, py), new Vector2(railRight, py), pocBrush, 1.5f);
                            }
                        }
                        else
                        {
                            float origin = p.StartBar < first ? (float)chartControl.CanvasLeft : chartControl.GetXByBarIndex(ChartBars, p.StartBar);
                            float end = Math.Min(rightBound - 78f, chartControl.GetXByBarIndex(ChartBars, Math.Min(last, p.EndBar)));
                            float span = Math.Max(0f, end - origin);
                            float width = Math.Min(86f, span * 0.36f);
                            if (width < 10f) continue;

                            foreach (var row in rows)
                            {
                                double price = FromTickKey(row.Key * ticksPerRow);
                                if (price < chartScale.MinValue - ticksPerRow * TickSize || price > chartScale.MaxValue) continue;
                                float y = chartScale.GetYByValue(price + ticksPerRow * TickSize);
                                float h = Math.Max(1f, chartScale.GetYByValue(price) - y - 1f);
                                float w = width * row.Volume / maxVol;
                                bool inVa = price >= p.Val && price <= p.Vah;
                                RenderTarget.FillRectangle(new RectangleF(origin, y, w, h), inVa ? vaBrush : baseBrush);
                                if (ShowSessionDeltaProfile && row.Delta != 0 && peakDelta > 0)
                                {
                                    float dw = (width * 0.48f) * Math.Abs(row.Delta) / peakDelta;
                                    RenderTarget.FillRectangle(new RectangleF(origin, y, Math.Max(1f, dw), h), row.Delta > 0 ? buyBrush : sellBrush);
                                }
                            }

                            if (p.Poc >= chartScale.MinValue && p.Poc <= chartScale.MaxValue)
                            {
                                float py = chartScale.GetYByValue(p.Poc);
                                RenderTarget.DrawLine(new Vector2(origin, py), new Vector2(end, py), pocBrush, 1.4f);
                                RenderTarget.DrawText(p.Tf + " POC", labelFormat, new RectangleF(origin + 2, py - 11, 56, 11), pocBrush);
                            }
                            if (p.Vah >= chartScale.MinValue && p.Vah <= chartScale.MaxValue)
                            {
                                float vy = chartScale.GetYByValue(p.Vah);
                                RenderTarget.DrawLine(new Vector2(origin, vy), new Vector2(end, vy), vaBrush, 1f, dashStyle);
                            }
                            if (p.Val >= chartScale.MinValue && p.Val <= chartScale.MaxValue)
                            {
                                float vy = chartScale.GetYByValue(p.Val);
                                RenderTarget.DrawLine(new Vector2(origin, vy), new Vector2(end, vy), vaBrush, 1f, dashStyle);
                            }
                        }
                    }
                }

                // Draw Virgin POC extensions
                foreach (var vp in vpocs)
                {
                    if (vp.Price < chartScale.MinValue || vp.Price > chartScale.MaxValue) continue;
                    float x1 = vp.StartBar < first ? (float)chartControl.CanvasLeft : chartControl.GetXByBarIndex(ChartBars, vp.StartBar);
                    float x2 = vp.IsVirgin ? (rightBound - 78f) : chartControl.GetXByBarIndex(ChartBars, Math.Min(last, vp.FilledBar));
                    if (x2 <= x1) continue;
                    float py = chartScale.GetYByValue(vp.Price);
                    using (var vpBrush = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, GetMtfColor(vp.Tf, vp.IsVirgin ? (byte)215 : (byte)95)))
                    {
                        RenderTarget.DrawLine(new Vector2(x1, py), new Vector2(x2, py), vpBrush, vp.IsVirgin ? 1.4f : 1f, dashStyle);
                        if (vp.IsVirgin)
                            RenderTarget.DrawText(vp.Tf + " vPOC", labelFormat, new RectangleF(Math.Max(x1, x2 - 64), py - 11, 64, 11), vpBrush);
                    }
                }
            }
        }

        private void DrawHistoricalAndSessionLevels(ChartControl chartControl, ChartScale chartScale, ContextBrainSnapshot snap, float rightBound, SharpDX.DirectWrite.TextFormat centerFmt)
        {
            List<HistoricalPocLine> pocsCopy;
            lock (_visualLock) pocsCopy = new List<HistoricalPocLine>(_pocHistory);

            int fromIdx = ChartBars.FromIndex, toIdx = ChartBars.ToIndex, totalBars = ChartBars.Count;
            float leftCanv = (float)chartControl.CanvasLeft;

            using (var dashStyle = new SharpDX.Direct2D1.StrokeStyle(RenderTarget.Factory, new SharpDX.Direct2D1.StrokeStyleProperties { DashStyle = SharpDX.Direct2D1.DashStyle.Dash }))
            using (var dotStyle  = new SharpDX.Direct2D1.StrokeStyle(RenderTarget.Factory, new SharpDX.Direct2D1.StrokeStyleProperties { DashStyle = SharpDX.Direct2D1.DashStyle.Dot }))
            using (var pillBg    = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(14, 19, 29, 224)))
            {
                foreach (HistoricalPocLine p in pocsCopy)
                {
                    if (DisplayMode == ContextBrainDisplayMode.Execution) break;
                    if (p.Price < chartScale.MinValue || p.Price > chartScale.MaxValue) continue;
                    int endIdx = p.IsFilled ? p.EndBarIdx : Math.Max(p.EndBarIdx, toIdx);
                    if (endIdx < fromIdx || p.StartBarIdx > toIdx) continue;

                    float x1 = p.StartBarIdx < fromIdx ? leftCanv : chartControl.GetXByBarIndex(ChartBars, Math.Max(0, Math.Min(totalBars - 1, p.StartBarIdx)));
                    float x2 = p.IsFilled ? (p.EndBarIdx > toIdx ? rightBound : chartControl.GetXByBarIndex(ChartBars, Math.Max(0, Math.Min(totalBars - 1, p.EndBarIdx)))) : rightBound - 40f;
                    float y  = chartScale.GetYByValue(p.Price);

                    using (var b = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, p.IsFilled ? new SharpDX.Color(195, 160, 60, 75) : new SharpDX.Color(255, 195, 45, 190)))
                    {
                        RenderTarget.DrawLine(new SharpDX.Vector2(x1, y), new SharpDX.Vector2(x2, y), b, p.IsFilled ? 0.9f : 1.3f, dotStyle);
                        if (!p.IsFilled)
                        {
                            var pill = new RoundedRectangle { Rect = new SharpDX.RectangleF(rightBound - 38f, y - 7.5f, 35f, 15f), RadiusX = 4f, RadiusY = 4f };
                            RenderTarget.FillRoundedRectangle(pill, pillBg); RenderTarget.DrawRoundedRectangle(pill, b, 0.9f);
                            RenderTarget.DrawText("vPOC", centerFmt, pill.Rect, b);
                        }
                    }
                }

                float sessX1 = _sessionStartBarIdx < fromIdx ? leftCanv : chartControl.GetXByBarIndex(ChartBars, Math.Max(0, Math.Min(totalBars - 1, _sessionStartBarIdx)));
                var items = new List<Tuple<double, string, SharpDX.Color, float>>();
                if (snap.SessionPoc > 0) items.Add(Tuple.Create(snap.SessionPoc, "POC", new SharpDX.Color(255, 210, 65, 215), 1.4f));
                bool showBothEdges = DisplayMode == ContextBrainDisplayMode.Analysis || snap.SessionVah <= 0 || snap.SessionVal <= 0;
                bool nearVah = Math.Abs(snap.LastPrice - snap.SessionVah) <= Math.Abs(snap.LastPrice - snap.SessionVal);
                if (snap.SessionVah > 0 && (showBothEdges || nearVah)) items.Add(Tuple.Create(snap.SessionVah, "VAH", new SharpDX.Color(95, 175, 255, 170), 1.0f));
                if (snap.SessionVal > 0 && (showBothEdges || !nearVah)) items.Add(Tuple.Create(snap.SessionVal, "VAL", new SharpDX.Color(95, 175, 255, 170), 1.0f));

                float lastTagY = -999f;
                foreach (var it in items.OrderBy(i => -i.Item1))
                {
                    if (it.Item1 < chartScale.MinValue || it.Item1 > chartScale.MaxValue) continue;
                    float y = chartScale.GetYByValue(it.Item1), tagY = Math.Abs(y - lastTagY) < 16f ? (lastTagY + 16f) : y;
                    lastTagY = tagY;

                    using (var lb = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, it.Item3))
                    {
                        RenderTarget.DrawLine(new SharpDX.Vector2(sessX1, y), new SharpDX.Vector2(rightBound - 40f, y), lb, it.Item4, it.Item2 == "POC" ? null : dashStyle);
                        var pill = new RoundedRectangle { Rect = new SharpDX.RectangleF(rightBound - 38f, tagY - 7.5f, 35f, 15f), RadiusX = 4f, RadiusY = 4f };
                        RenderTarget.FillRoundedRectangle(pill, pillBg); RenderTarget.DrawRoundedRectangle(pill, lb, 1.0f);
                        RenderTarget.DrawText(it.Item2, centerFmt, pill.Rect, lb);
                    }
                }
            }
        }

        private void DrawVectorMarkersAndPills(ChartControl chartControl, ChartScale chartScale, SharpDX.DirectWrite.TextFormat centerFmt, SharpDX.DirectWrite.TextFormat microFmt)
        {
            if (ChartBars == null || ChartBars.Count == 0) return;

            int totalBars = ChartBars.Count, fromIdx = ChartBars.FromIndex, toIdx = ChartBars.ToIndex;
            List<ChartMarker> markersCopy;
            lock (_visualLock)
                markersCopy = _chartMarkers.Where(m => m.BarIdx >= fromIdx && m.BarIdx <= toIdx
                    && m.Price >= chartScale.MinValue && m.Price <= chartScale.MaxValue && MarkerPriority(m) > 0).ToList();

            var groupedCounts = new Dictionary<ChartMarker, int>();
            if (DisplayMode == ContextBrainDisplayMode.Execution)
            {
                var representatives = new List<ChartMarker>();
                foreach (var marker in markersCopy.OrderByDescending(MarkerPriority).ThenByDescending(m => m.BarIdx))
                {
                    var nearby = representatives.FirstOrDefault(m => Math.Abs(m.BarIdx - marker.BarIdx) <= 2
                        && Math.Abs(m.Price - marker.Price) <= TickSize * 4);
                    if (nearby == null) representatives.Add(marker);
                    else groupedCounts[nearby] = groupedCounts.TryGetValue(nearby, out int count) ? count + 1 : 1;
                }
                markersCopy = representatives;
            }
            if (markersCopy.Count == 0) return;

            using (var darkFill  = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(12, 16, 24, 235)))
            using (var cyanMain  = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(0, 225, 255, 255)))
            using (var cyanBg    = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(8, 44, 58, 228)))
            using (var cyanGlow  = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(0, 225, 255, 48)))
            using (var amberMain = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(255, 165, 45, 255)))
            using (var amberGlow = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(255, 165, 45, 48)))
            using (var magMain   = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(245, 95, 240, 255)))
            using (var magBg     = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(56, 16, 56, 228)))
            using (var bullPill  = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(42, 232, 136, 250)))
            using (var bullBg    = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(16, 52, 36, 226)))
            using (var bullGlow  = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(42, 232, 136, 55)))
            using (var bearPill  = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(255, 85, 108, 250)))
            using (var bearBg    = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(58, 18, 28, 226)))
            using (var bearGlow  = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(255, 85, 108, 55)))
            using (var goldMain  = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(255, 220, 75, 255)))
            using (var goldBg    = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, new SharpDX.Color(58, 44, 12, 238)))
            {
                foreach (ChartMarker m in markersCopy)
                {
                    if (m.BarIdx < fromIdx || m.BarIdx > toIdx || m.BarIdx < 0 || m.BarIdx >= totalBars) continue;
                    if (m.Price < chartScale.MinValue || m.Price > chartScale.MaxValue) continue;

                    float x = chartControl.GetXByBarIndex(ChartBars, m.BarIdx), y = chartScale.GetYByValue(m.Price);
                    if (groupedCounts.TryGetValue(m, out int companions))
                        RenderTarget.DrawText($"+{companions}", microFmt, new RectangleF(x + 10f, y - 7f, 23f, 12f), goldMain);

                    if (m.Kind == MarkerKind.Sweep && ShowSweepIcons)
                    {
                        float cy = m.IsBull ? (y + 15f) : (y - 15f);
                        var accent = m.IsBull ? cyanMain : amberMain;
                        RenderTarget.FillEllipse(new SharpDX.Direct2D1.Ellipse(new SharpDX.Vector2(x, cy), 10f, 10f), m.IsBull ? cyanGlow : amberGlow);
                        RenderTarget.FillEllipse(new SharpDX.Direct2D1.Ellipse(new SharpDX.Vector2(x, cy), 7.2f, 7.2f), darkFill);
                        RenderTarget.DrawEllipse(new SharpDX.Direct2D1.Ellipse(new SharpDX.Vector2(x, cy), 7.2f, 7.2f), accent, 1.3f);
                        DrawVectorLightning(x, cy, accent);
                    }
                    else if (m.Kind == MarkerKind.EarlyAbsorption && ShowPersistentZones)
                    {
                        float cy = m.IsBull ? (y + 28f) : (y - 28f);
                        RenderTarget.FillEllipse(new SharpDX.Direct2D1.Ellipse(new SharpDX.Vector2(x, cy), 11f, 11f), m.IsBull ? bullGlow : bearGlow);
                        DrawVectorDiamond(x, cy, 6.8f, darkFill, m.IsBull ? bullPill : bearPill);
                    }
                    else if (m.Kind == MarkerKind.ZoneReaction && EnableZoneReactions)
                    {
                        float cy = m.IsBull ? (y + 22f) : (y - 22f);
                        string tag = string.IsNullOrEmpty(m.CustomTag) ? (m.IsBull ? "RXN ▲" : "RXN ▼") : m.CustomTag;
                        float w = m.IsStar ? 64f : 52f;
                        var pill = new RoundedRectangle { Rect = new SharpDX.RectangleF(x - w * 0.5f, cy - 8.5f, w, 17f), RadiusX = 4.5f, RadiusY = 4.5f };
                        var fg = m.IsStar ? goldMain : (m.IsBull ? bullPill : bearPill);
                        var bg = m.IsStar ? goldBg   : (m.IsBull ? bullBg   : bearBg);
                        RenderTarget.FillEllipse(new SharpDX.Direct2D1.Ellipse(new SharpDX.Vector2(x, cy), w * 0.45f, 11f), m.IsBull ? bullGlow : bearGlow);
                        RenderTarget.FillRoundedRectangle(pill, bg); RenderTarget.DrawRoundedRectangle(pill, fg, 1.4f);
                        RenderTarget.DrawText(tag, centerFmt, pill.Rect, fg);
                    }
                    else if (m.Kind == MarkerKind.StopRun && ShowStopRuns)
                    {
                        float cy = m.IsBull ? (y - 22f) : (y + 22f);
                        string tag = string.IsNullOrEmpty(m.CustomTag) ? (m.IsBull ? "STOP ▲" : "STOP ▼") : m.CustomTag;
                        var pill = new RoundedRectangle { Rect = new SharpDX.RectangleF(x - 36f, cy - 8.5f, 72f, 17f), RadiusX = 4.5f, RadiusY = 4.5f };
                        RenderTarget.FillRoundedRectangle(pill, goldBg); RenderTarget.DrawRoundedRectangle(pill, goldMain, 1.4f);
                        RenderTarget.DrawText(tag, centerFmt, pill.Rect, goldMain);
                    }
                    else if (m.Kind == MarkerKind.Iceberg && ShowIcebergs)
                    {
                        string tag = string.IsNullOrEmpty(m.CustomTag) ? (m.IsBull ? "ICE B" : "ICE S") : m.CustomTag;
                        var fg = m.IsBull ? cyanMain : magMain; var bg = m.IsBull ? cyanBg : magBg;
                        var pill = new RoundedRectangle { Rect = new SharpDX.RectangleF(x - 24f, y - 8f, 48f, 16f), RadiusX = 4f, RadiusY = 4f };
                        RenderTarget.FillRoundedRectangle(pill, bg); RenderTarget.DrawRoundedRectangle(pill, fg, 1.2f);
                        RenderTarget.DrawText(tag, centerFmt, pill.Rect, fg);
                    }
                    else if (m.Kind == MarkerKind.HeatmapWallAbsorb && ShowHeatmapEvents)
                    {
                        var fg = m.IsBull ? bullPill : bearPill;
                        RenderTarget.FillEllipse(new SharpDX.Direct2D1.Ellipse(new SharpDX.Vector2(x, y), 8.5f, 8.5f), m.IsBull ? bullGlow : bearGlow);
                        RenderTarget.DrawEllipse(new SharpDX.Direct2D1.Ellipse(new SharpDX.Vector2(x, y), 5.8f, 5.8f), fg, 1.4f);
                        if (!string.IsNullOrEmpty(m.CustomTag))
                            RenderTarget.DrawText(m.CustomTag, microFmt, new SharpDX.RectangleF(x + 7.5f, y - 5.5f, 32f, 11f), fg);
                    }
                    else if (m.Kind == MarkerKind.HeatmapWallPull && ShowHeatmapEvents)
                    {
                        RenderTarget.DrawLine(new SharpDX.Vector2(x - 3.6f, y - 3.6f), new SharpDX.Vector2(x + 3.6f, y + 3.6f), amberMain, 1.4f);
                        RenderTarget.DrawLine(new SharpDX.Vector2(x + 3.6f, y - 3.6f), new SharpDX.Vector2(x - 3.6f, y + 3.6f), amberMain, 1.4f);
                    }
                    else if (m.Kind == MarkerKind.Retest50Entry && EnableAuto50Retest)
                    {
                        float cy = m.IsBull ? (y + 20f) : (y - 20f);
                        string tag = string.IsNullOrEmpty(m.CustomTag) ? (m.IsBull ? "50% IN ▲" : "50% IN ▼") : m.CustomTag;
                        var pill = new RoundedRectangle { Rect = new SharpDX.RectangleF(x - 32f, cy - 8f, 64f, 16f), RadiusX = 4f, RadiusY = 4f };
                        RenderTarget.FillRoundedRectangle(pill, goldBg); RenderTarget.DrawRoundedRectangle(pill, goldMain, 1.3f);
                        RenderTarget.DrawText(tag, centerFmt, pill.Rect, goldMain);
                    }
                    else if (m.Kind == MarkerKind.AggressiveSweep && ShowAggSweepChevrons)
                    {
                        DrawVectorChevron(x, y, m.IsBull, m.IsBull ? bullPill : bearPill);
                    }
                    else if ((m.Kind == MarkerKind.Choch || m.Kind == MarkerKind.Bos) && ShowChochBosPills)
                    {
                        float cy = m.IsBull ? (y - 18f) : (y + 18f);
                        string txt = m.Kind == MarkerKind.Choch ? (m.IsBull ? "CHoCH ▲" : "CHoCH ▼") : (m.IsBull ? "BOS ▲" : "BOS ▼");
                        float w = m.Kind == MarkerKind.Choch ? 54f : 42f;
                        var pill = new RoundedRectangle { Rect = new SharpDX.RectangleF(x - w * 0.5f, cy - 7.5f, w, 15f), RadiusX = 4f, RadiusY = 4f };
                        var fg = m.IsBull ? bullPill : bearPill; var bg = m.IsBull ? bullBg : bearBg;
                        RenderTarget.FillRoundedRectangle(pill, bg); RenderTarget.DrawRoundedRectangle(pill, fg, 1.0f);
                        RenderTarget.DrawText(txt, centerFmt, pill.Rect, fg);
                    }
                }
            }
        }

        private int MarkerPriority(ChartMarker marker)
        {
            switch (marker.Kind)
            {
                case MarkerKind.ZoneReaction: return EnableZoneReactions ? (marker.IsStar ? 11 : 9) : 0;
                case MarkerKind.Retest50Entry: return EnableAuto50Retest ? 10 : 0;
                case MarkerKind.EarlyAbsorption: return ShowPersistentZones ? 8 : 0;
                case MarkerKind.Choch: return ShowChochBosPills ? 7 : 0;
                case MarkerKind.StopRun: return ShowStopRuns ? 6 : 0;
                case MarkerKind.Bos: return ShowChochBosPills ? 5 : 0;
                case MarkerKind.Iceberg: return ShowIcebergs ? 4 : 0;
                case MarkerKind.Sweep: return ShowSweepIcons ? 3 : 0;
                case MarkerKind.AggressiveSweep: return ShowAggSweepChevrons ? 2 : 0;
                case MarkerKind.HeatmapWallAbsorb:
                case MarkerKind.HeatmapWallPull: return ShowHeatmapEvents ? 1 : 0;
                default: return 0;
            }
        }

        private void DrawVectorLightning(float cx, float cy, SharpDX.Direct2D1.SolidColorBrush brush)
        {
            using (var geo = new SharpDX.Direct2D1.PathGeometry(RenderTarget.Factory))
            {
                using (var sink = geo.Open())
                {
                    sink.BeginFigure(new SharpDX.Vector2(cx + 1.0f, cy - 4.6f), SharpDX.Direct2D1.FigureBegin.Filled);
                    sink.AddLine(new SharpDX.Vector2(cx - 2.9f, cy + 0.5f)); sink.AddLine(new SharpDX.Vector2(cx - 0.2f, cy + 0.5f));
                    sink.AddLine(new SharpDX.Vector2(cx - 1.0f, cy + 4.6f)); sink.AddLine(new SharpDX.Vector2(cx + 2.9f, cy - 0.5f));
                    sink.AddLine(new SharpDX.Vector2(cx + 0.2f, cy - 0.5f)); sink.EndFigure(SharpDX.Direct2D1.FigureEnd.Closed); sink.Close();
                }
                RenderTarget.FillGeometry(geo, brush);
            }
        }

        private void DrawVectorDiamond(float cx, float cy, float r, SharpDX.Direct2D1.SolidColorBrush fill, SharpDX.Direct2D1.SolidColorBrush stroke)
        {
            using (var geo = new SharpDX.Direct2D1.PathGeometry(RenderTarget.Factory))
            {
                using (var sink = geo.Open())
                {
                    sink.BeginFigure(new SharpDX.Vector2(cx, cy - r), SharpDX.Direct2D1.FigureBegin.Filled);
                    sink.AddLine(new SharpDX.Vector2(cx + r, cy)); sink.AddLine(new SharpDX.Vector2(cx, cy + r));
                    sink.AddLine(new SharpDX.Vector2(cx - r, cy)); sink.EndFigure(SharpDX.Direct2D1.FigureEnd.Closed); sink.Close();
                }
                RenderTarget.FillGeometry(geo, fill); RenderTarget.DrawGeometry(geo, stroke, 1.5f);
            }
        }

        private void DrawVectorChevron(float cx, float cy, bool isUp, SharpDX.Direct2D1.SolidColorBrush brush)
        {
            float d = isUp ? -1f : 1f;
            RenderTarget.DrawLine(new SharpDX.Vector2(cx - 4.5f, cy - d * 2f), new SharpDX.Vector2(cx, cy + d * 2.5f), brush, 1.6f);
            RenderTarget.DrawLine(new SharpDX.Vector2(cx + 4.5f, cy - d * 2f), new SharpDX.Vector2(cx, cy + d * 2.5f), brush, 1.6f);
            RenderTarget.DrawLine(new SharpDX.Vector2(cx - 4.5f, cy - d * 5.2f), new SharpDX.Vector2(cx, cy - d * 1.0f), brush, 1.4f);
            RenderTarget.DrawLine(new SharpDX.Vector2(cx + 4.5f, cy - d * 5.2f), new SharpDX.Vector2(cx, cy - d * 1.0f), brush, 1.4f);
        }

        private void QueueHudOverlay(ChartControl chartControl, ContextBrainSnapshot snapshot)
        {
            if (ReferenceEquals(snapshot, _renderedHudSnapshot)
                || System.Threading.Interlocked.Exchange(ref _hudUpdateQueued, 1) != 0)
                return;

            _hudChart = chartControl;
            chartControl.Dispatcher.InvokeAsync(() =>
            {
                try
                {
                    if (State == State.Terminated || SkipPlaybackGraphics) return;
                    AttachReviewHandlers(chartControl);
                    if (!ShowHud) return;
                    if (_hudImage == null) CreateHudOverlay();
                    else if (!UserControlCollection.Contains(_hudOverlay)) UserControlCollection.Add(_hudOverlay);

                    using (var title = _titleFont.ToDirectWriteTextFormat())
                    using (var value = _valFont.ToDirectWriteTextFormat())
                    using (var mono = _monoFont.ToDirectWriteTextFormat())
                    using (var micro = _microFont.ToDirectWriteTextFormat())
                    using (var center = _badgeFont.ToDirectWriteTextFormat())
                    {
                        center.TextAlignment = SharpDX.DirectWrite.TextAlignment.Center;
                        center.ParagraphAlignment = SharpDX.DirectWrite.ParagraphAlignment.Center;
                        _hudTarget.BeginDraw();
                        _hudTarget.Clear(new Color4(0, 0, 0, 0));
                        DrawPremiumHud(_hudTarget, snapshot, title, value, mono, micro, center);
                        _hudTarget.EndDraw();
                    }

                    using (var bitmapLock = _hudBitmap.Lock(SharpDX.WIC.BitmapLockFlags.Read))
                    {
                        var data = bitmapLock.Data;
                        _hudPixels.WritePixels(new Int32Rect(0, 0, _hudPixels.PixelWidth, _hudPixels.PixelHeight),
                            data.DataPointer, bitmapLock.Stride * _hudPixels.PixelHeight, bitmapLock.Stride);
                    }
                    _renderedHudSnapshot = snapshot;
                    _hudRenderFault = !_hudImage.IsLoaded;
                }
                catch (Exception ex)
                {
                    if (!_hudRenderFault) Print($"ContextBrain HUD display: {ex.Message}");
                    _hudRenderFault = true;
                }
                finally
                {
                    System.Threading.Interlocked.Exchange(ref _hudUpdateQueued, 0);
                }
            });
        }

        private void CreateHudOverlay()
        {
            const int width = 420, height = 244;
            _hudImagingFactory = new SharpDX.WIC.ImagingFactory();
            _hudBitmap = new SharpDX.WIC.Bitmap(_hudImagingFactory, width, height,
                SharpDX.WIC.PixelFormat.Format32bppPBGRA, SharpDX.WIC.BitmapCreateCacheOption.CacheOnLoad);
            _hudFactory = new SharpDX.Direct2D1.Factory();
            _hudTarget = new WicRenderTarget(_hudFactory, _hudBitmap, new RenderTargetProperties());
            _hudPixels = new System.Windows.Media.Imaging.WriteableBitmap(width, height, 96, 96, PixelFormats.Pbgra32, null);
            bool alignRight = HudCorner == ContextBrainHudCorner.TopRight || HudCorner == ContextBrainHudCorner.BottomRight;
            bool alignTop = HudCorner == ContextBrainHudCorner.TopLeft || HudCorner == ContextBrainHudCorner.TopRight;
            _hudImage = new System.Windows.Controls.Image
            {
                Source = _hudPixels, Width = width, Height = height,
                Stretch = System.Windows.Media.Stretch.None, IsHitTestVisible = false
            };
            _hudOffset = new TranslateTransform();
            _hudOverlay = new System.Windows.Controls.Grid
            {
                Width = width, Height = height,
                HorizontalAlignment = alignRight ? HorizontalAlignment.Right : HorizontalAlignment.Left,
                VerticalAlignment = alignTop ? VerticalAlignment.Top : VerticalAlignment.Bottom,
                Margin = new Thickness(14, 32, alignRight && ShowAtasFullDom ? AtasDomMaxWidthPx + 14 : 14, ShowBrainDirectionStrip ? 124 : 18),
                RenderTransform = _hudOffset
            };
            _hudOverlay.Children.Add(_hudImage);
            var handle = new System.Windows.Controls.Border
            {
                Background = Brushes.Transparent, Height = 23,
                VerticalAlignment = VerticalAlignment.Top,
                Cursor = System.Windows.Input.Cursors.SizeAll,
                ToolTip = "Drag the dashboard"
            };
            System.Windows.Point last = default;
            handle.PreviewMouseLeftButtonDown += (sender, args) =>
            {
                last = args.GetPosition(_hudChart);
                args.Handled = handle.CaptureMouse();
            };
            handle.PreviewMouseMove += (sender, args) =>
            {
                if (!handle.IsMouseCaptured || args.LeftButton != System.Windows.Input.MouseButtonState.Pressed) return;
                var point = args.GetPosition(_hudChart);
                var origin = _hudOverlay.TranslatePoint(new System.Windows.Point(), _hudChart);
                double x = Math.Max(0, Math.Min(_hudChart.ActualWidth - width, origin.X + point.X - last.X));
                double y = Math.Max(0, Math.Min(_hudChart.ActualHeight - height, origin.Y + point.Y - last.Y));
                _hudOffset.X += x - origin.X;
                _hudOffset.Y += y - origin.Y;
                last = point;
                args.Handled = true;
            };
            handle.PreviewMouseLeftButtonUp += (sender, args) =>
            {
                if (!handle.IsMouseCaptured) return;
                handle.ReleaseMouseCapture();
                args.Handled = true;
            };
            _hudOverlay.Children.Add(handle);
            System.Windows.Controls.Panel.SetZIndex(_hudOverlay, 901);
            UserControlCollection.Add(_hudOverlay);
        }

        private void RemoveHudOverlay()
        {
            if (_hudChart == null) return;
            _hudChart.Dispatcher.InvokeAsync(() =>
            {
                if (_chartHandlersAttached)
                {
                    _hudChart.PreviewMouseLeftButtonDown -= SetManualVwapAnchor;
                }
                if (_absorptionOverlay != null) UserControlCollection.Remove(_absorptionOverlay);
                _absorptionOverlay = null;
                _absorptionDrawing = null;
                if (_hudOverlay != null) UserControlCollection.Remove(_hudOverlay);
                _hudOverlay = null;
                _hudOffset = null;
                _hudImage = null;
                _hudPixels = null;
                _hudTarget?.Dispose();
                _hudBitmap?.Dispose();
                _hudFactory?.Dispose();
                _hudImagingFactory?.Dispose();
            });
        }

        private void DrawHudFallback(ChartControl chartControl, ContextBrainSnapshot snap,
            SharpDX.DirectWrite.TextFormat micro, SharpDX.DirectWrite.TextFormat center)
        {
            bool right = HudCorner == ContextBrainHudCorner.TopRight || HudCorner == ContextBrainHudCorner.BottomRight;
            bool top = HudCorner == ContextBrainHudCorner.TopLeft || HudCorner == ContextBrainHudCorner.TopRight;
            float x = right ? (float)chartControl.CanvasRight - 426f - (ShowAtasFullDom ? AtasDomMaxWidthPx : 0f)
                : (float)chartControl.CanvasLeft + 14f;
            float y = top ? (float)ChartPanel.Y + 32f : (float)(ChartPanel.Y + ChartPanel.H) - (ShowBrainDirectionStrip ? 362f : 256f);
            var transform = RenderTarget.Transform;
            using (var title = _titleFont.ToDirectWriteTextFormat())
            using (var value = _valFont.ToDirectWriteTextFormat())
            using (var mono = _monoFont.ToDirectWriteTextFormat())
            {
                try
                {
                    RenderTarget.Transform = Matrix3x2.Translation(Math.Max(6f, x), Math.Max((float)ChartPanel.Y + 6f, y)) * transform;
                    DrawPremiumHud(RenderTarget, snap, title, value, mono, micro, center);
                }
                finally { RenderTarget.Transform = transform; }
            }
        }


        private void DrawPremiumHud(SharpDX.Direct2D1.RenderTarget target, ContextBrainSnapshot snap,
            SharpDX.DirectWrite.TextFormat titleFmt, SharpDX.DirectWrite.TextFormat valFmt,
            SharpDX.DirectWrite.TextFormat monoFmt, SharpDX.DirectWrite.TextFormat microFmt, SharpDX.DirectWrite.TextFormat centerFmt)
        {
            bool hasSetup   = !string.IsNullOrEmpty(snap.ActiveSetupBanner);
            bool hasL2Ev    = snap.LastL2EventType != L2OrderFlowEventType.None && !string.IsNullOrEmpty(snap.LastL2EventText);
            string stripTxt = hasSetup ? snap.ActiveSetupBanner : (hasL2Ev ? snap.LastL2EventText : string.Empty);
            bool hasStrip   = !string.IsNullOrEmpty(stripTxt);

            float boxW = 412f, boxH = hasStrip ? 236f : 210f, x = 0f, y = 0f;

            SharpDX.Color accentCol, accentTint;
            switch (snap.Regime)
            {
                case ContextBrainRegime.TrendUp:           accentCol = new SharpDX.Color(42, 228, 132, 255);  accentTint = new SharpDX.Color(42, 228, 132, 34); break;
                case ContextBrainRegime.TrendDown:         accentCol = new SharpDX.Color(255, 78, 100, 255);  accentTint = new SharpDX.Color(255, 78, 100, 34); break;
                case ContextBrainRegime.FailedAuctionUp:   accentCol = new SharpDX.Color(0, 225, 255, 255);   accentTint = new SharpDX.Color(0, 225, 255, 34);  break;
                case ContextBrainRegime.FailedAuctionDown: accentCol = new SharpDX.Color(255, 155, 50, 255);  accentTint = new SharpDX.Color(255, 155, 50, 34); break;
                case ContextBrainRegime.RangeRotation:     accentCol = new SharpDX.Color(110, 185, 255, 255); accentTint = new SharpDX.Color(110, 185, 255, 30); break;
                default:                                   accentCol = new SharpDX.Color(165, 180, 200, 255); accentTint = new SharpDX.Color(165, 180, 200, 25); break;
            }

            using (var shadowB = new SharpDX.Direct2D1.SolidColorBrush(target, new SharpDX.Color(0, 0, 0, 118)))
            using (var cardBg  = new SharpDX.Direct2D1.SolidColorBrush(target, new SharpDX.Color(12, 16, 24, 255)))
            using (var hdrBg   = new SharpDX.Direct2D1.SolidColorBrush(target, new SharpDX.Color(20, 27, 40, 255)))
            using (var cardBrd = new SharpDX.Direct2D1.SolidColorBrush(target, new SharpDX.Color(68, 86, 114, 155)))
            using (var accB    = new SharpDX.Direct2D1.SolidColorBrush(target, accentCol))
            using (var accG    = new SharpDX.Direct2D1.SolidColorBrush(target, accentTint))
            using (var insetBg = new SharpDX.Direct2D1.SolidColorBrush(target, new SharpDX.Color(255, 255, 255, 12)))
            using (var pillBg  = new SharpDX.Direct2D1.SolidColorBrush(target, new SharpDX.Color(255, 255, 255, 16)))
            using (var divB    = new SharpDX.Direct2D1.SolidColorBrush(target, new SharpDX.Color(75, 92, 120, 90)))
            using (var bullB   = new SharpDX.Direct2D1.SolidColorBrush(target, new SharpDX.Color(42, 222, 130, 245)))
            using (var bullT   = new SharpDX.Direct2D1.SolidColorBrush(target, new SharpDX.Color(42, 222, 130, 26)))
            using (var bearB   = new SharpDX.Direct2D1.SolidColorBrush(target, new SharpDX.Color(245, 75, 98, 245)))
            using (var bearT   = new SharpDX.Direct2D1.SolidColorBrush(target, new SharpDX.Color(245, 75, 98, 26)))
            using (var cyanB   = new SharpDX.Direct2D1.SolidColorBrush(target, new SharpDX.Color(0, 225, 255, 255)))
            using (var cyanT   = new SharpDX.Direct2D1.SolidColorBrush(target, new SharpDX.Color(0, 225, 255, 32)))
            using (var whiteB  = new SharpDX.Direct2D1.SolidColorBrush(target, new SharpDX.Color(238, 244, 252, 255)))
            using (var mutedB  = new SharpDX.Direct2D1.SolidColorBrush(target, new SharpDX.Color(135, 152, 178, 255)))
            using (var goldB   = new SharpDX.Direct2D1.SolidColorBrush(target, new SharpDX.Color(255, 212, 75, 255)))
            using (var goldT   = new SharpDX.Direct2D1.SolidColorBrush(target, new SharpDX.Color(255, 212, 75, 32)))
            using (var alertT  = new SharpDX.Direct2D1.SolidColorBrush(target, new SharpDX.Color(255, 145, 45, 36)))
            using (var alertB  = new SharpDX.Direct2D1.SolidColorBrush(target, new SharpDX.Color(255, 170, 65, 255)))
            {
                target.FillRoundedRectangle(new RoundedRectangle { Rect = new SharpDX.RectangleF(x + 3f, y + 4f, boxW, boxH), RadiusX = 10f, RadiusY = 10f }, shadowB);
                var cardRect = new RoundedRectangle { Rect = new SharpDX.RectangleF(x, y, boxW, boxH), RadiusX = 10f, RadiusY = 10f };
                target.FillRoundedRectangle(cardRect, cardBg);
                target.FillRoundedRectangle(new RoundedRectangle { Rect = new SharpDX.RectangleF(x + 1f, y + 1f, boxW - 2f, 34f), RadiusX = 9f, RadiusY = 9f }, hdrBg);
                target.DrawRoundedRectangle(cardRect, cardBrd, 1.1f);
                target.FillRoundedRectangle(new RoundedRectangle { Rect = new SharpDX.RectangleF(x + 1.5f, y + 10f, 3.2f, boxH - 20f), RadiusX = 1.5f, RadiusY = 1.5f }, accB);

                float px = x + 14f, pw = boxW - 26f, dotY = y + 18f;
                target.FillEllipse(new SharpDX.Direct2D1.Ellipse(new SharpDX.Vector2(px + 5f, dotY), 6.5f, 6.5f), accG);
                target.FillEllipse(new SharpDX.Direct2D1.Ellipse(new SharpDX.Vector2(px + 5f, dotY), 3.4f, 3.4f), accB);
                target.DrawText(snap.RegimeLabel, titleFmt, new SharpDX.RectangleF(px + 16f, y + 9f, ShowSessionContext ? 117f : 200f, 18f), whiteB, DrawTextOptions.Clip);
                if (ShowSessionContext && snap.MarketTime != DateTime.MinValue)
                {
                    var session = ReadSessionContext(snap.MarketTime);
                    target.DrawText(session.Phase, microFmt,
                        new RectangleF(px + 134f, y + 10f, boxW - 295f, 15f), mutedB, DrawTextOptions.Clip);
                }

                var gexPill = new RoundedRectangle { Rect = new SharpDX.RectangleF(x + boxW - 144f, y + 9f, 44f, 17f), RadiusX = 4f, RadiusY = 4f };
                target.FillRoundedRectangle(gexPill, snap.IsPositiveGex ? bullT : bearT);
                target.DrawText(snap.IsPositiveGex ? "+GEX" : "-GEX", centerFmt, gexPill.Rect, snap.IsPositiveGex ? bullB : bearB);

                var l2Pill = new RoundedRectangle { Rect = new SharpDX.RectangleF(x + boxW - 94f, y + 9f, 82f, 17f), RadiusX = 4f, RadiusY = 4f };
                target.FillRoundedRectangle(l2Pill, pillBg);
                target.DrawText(UseDatabentoReplay ? _replayStatus : snap.HasLiveL2 ? $"L2 {snap.LiveBidLevels}/{snap.LiveAskLevels}" : "L2 N/A", centerFmt, l2Pill.Rect, snap.HasLiveL2 ? whiteB : mutedB);

                float cy = y + 44f, barX = px + 44f, barW = pw - 88f, bullW = Math.Max(4f, (float)(barW * (snap.BullProbPct / 100.0)));
                target.DrawText($"{snap.BullProbPct:0}%", monoFmt, new SharpDX.RectangleF(px, cy - 2f, 40f, 16f), bullB);
                target.FillRoundedRectangle(new RoundedRectangle { Rect = new SharpDX.RectangleF(barX, cy + 2f, barW, 8f), RadiusX = 4f, RadiusY = 4f }, bearB);
                target.FillRoundedRectangle(new RoundedRectangle { Rect = new SharpDX.RectangleF(barX, cy + 2f, bullW, 8f), RadiusX = 4f, RadiusY = 4f }, bullB);
                target.DrawLine(new SharpDX.Vector2(barX + barW * 0.5f, cy), new SharpDX.Vector2(barX + barW * 0.5f, cy + 12f), cardBg, 1.5f);
                target.DrawText($"{snap.BearProbPct:0}%", monoFmt, new SharpDX.RectangleF(barX + barW + 8f, cy - 2f, 40f, 16f), bearB);

                cy += 20f;
                var algoStrip = new RoundedRectangle { Rect = new SharpDX.RectangleF(px, cy, pw, 20f), RadiusX = 4f, RadiusY = 4f };
                target.FillRoundedRectangle(algoStrip, snap.AlgoPressureDir == 1 ? bullT : (snap.AlgoPressureDir == -1 ? bearT : insetBg));
                target.DrawText(string.IsNullOrEmpty(snap.AlgoRadarText) ? "ALGOS: NEUTRAL" : snap.AlgoRadarText, centerFmt, algoStrip.Rect, snap.AlgoPressureDir == 1 ? bullB : (snap.AlgoPressureDir == -1 ? bearB : mutedB));

                cy += 26f;
                var actStrip = new RoundedRectangle { Rect = new SharpDX.RectangleF(px, cy, pw, 28f), RadiusX = 6f, RadiusY = 6f };
                target.FillRoundedRectangle(actStrip, insetBg); target.DrawRoundedRectangle(actStrip, divB, 0.8f);
                var actPill = new RoundedRectangle { Rect = new SharpDX.RectangleF(px + 6f, cy + 5f, 92f, 18f), RadiusX = 4f, RadiusY = 4f };
                target.FillRoundedRectangle(actPill, accG); target.DrawRoundedRectangle(actPill, accB, 0.9f);
                target.DrawText(snap.ActionBadge, centerFmt, actPill.Rect, accB);
                GetHudAdvisory(snap, out string advisory, out string room);
                if (Connection.PlaybackConnection == null)
                    RecordHudAdvisory(snap, advisory, room);
                target.DrawText(advisory, valFmt, new SharpDX.RectangleF(px + 106f, cy + 6f, pw - 112f, 18f), goldB, DrawTextOptions.Clip);

                cy += 36f; float colW = pw / 3f;
                target.DrawText("STRUCTURE", microFmt, new SharpDX.RectangleF(px, cy, colW, 12f), mutedB);
                target.DrawText(snap.LastStructureTag, valFmt, new SharpDX.RectangleF(px, cy + 13f, colW, 16f), whiteB);

                target.DrawText("PROFILE", microFmt, new SharpDX.RectangleF(px + colW, cy, colW, 12f), mutedB);
                target.DrawText(snap.ProfileShape, valFmt, new SharpDX.RectangleF(px + colW, cy + 13f, colW, 16f), whiteB);

                string nearDomStr = snap.HasLiveL2 ? $"{snap.NearBidContracts}B / {snap.NearAskContracts}A" : (snap.CvdFreightTrain == 1 ? "BULL SURGE" : (snap.CvdFreightTrain == -1 ? "BEAR SURGE" : "NORMAL"));
                var domCol = snap.HasLiveL2 ? (snap.NearBidContracts > snap.NearAskContracts * 1.2 ? bullB : (snap.NearAskContracts > snap.NearBidContracts * 1.2 ? bearB : whiteB)) : whiteB;
                target.DrawText(snap.HasLiveL2 ? "NEAR DOM (10pt)" : "CVD FLOW", microFmt, new SharpDX.RectangleF(px + colW * 2f, cy, colW, 12f), mutedB);
                target.DrawText(nearDomStr, valFmt, new SharpDX.RectangleF(px + colW * 2f, cy + 13f, colW, 16f), domCol);

                cy += 36f;
                if (hasStrip)
                {
                    bool isStop = !hasSetup && (snap.LastL2EventType == L2OrderFlowEventType.BuyStopRun || snap.LastL2EventType == L2OrderFlowEventType.SellStopRun);
                    bool isIce  = !hasSetup && (snap.LastL2EventType == L2OrderFlowEventType.BuyIceberg || snap.LastL2EventType == L2OrderFlowEventType.SellIceberg);
                    bool isBul  = !hasSetup && (snap.LastL2EventType == L2OrderFlowEventType.BuyIceberg || snap.LastL2EventType == L2OrderFlowEventType.AggressiveBuySweep || snap.LastL2EventType == L2OrderFlowEventType.AskSpoofPull);
                    var eBg = (hasSetup || isStop) ? goldT : (isIce ? cyanT : (isBul ? bullT : alertT));
                    var eFg = (hasSetup || isStop) ? goldB : (isIce ? cyanB : (isBul ? bullB : alertB));

                    var evBox = new RoundedRectangle { Rect = new SharpDX.RectangleF(px, cy, pw, 22f), RadiusX = 4f, RadiusY = 4f };
                    target.FillRoundedRectangle(evBox, eBg); target.DrawText(stripTxt, centerFmt, evBox.Rect, eFg);
                    cy += 26f;
                }

                float halfW = (pw - 8f) * 0.5f;
                target.FillRoundedRectangle(new RoundedRectangle { Rect = new SharpDX.RectangleF(px, cy, halfW, 34f), RadiusX = 6f, RadiusY = 6f }, bullT);
                target.FillRoundedRectangle(new RoundedRectangle { Rect = new SharpDX.RectangleF(px + halfW + 8f, cy, halfW, 34f), RadiusX = 6f, RadiusY = 6f }, bearT);

                target.DrawText(snap.RealisticUpTarget > 0 ? $"▲ {snap.RealisticUpTarget:0.00}" : "▲ OPEN SKY", monoFmt, new SharpDX.RectangleF(px + 8f, cy + 4f, halfW - 14f, 15f), bullB);
                target.DrawText(snap.RealisticUpTarget > 0 ? $"+{(snap.RealisticUpTarget - snap.LastPrice):0.0}pt  •  {snap.RealisticUpTargetLabel}" : "NO WALL IN 45pt", microFmt, new SharpDX.RectangleF(px + 8f, cy + 19f, halfW - 14f, 12f), mutedB);

                target.DrawText(snap.RealisticDownTarget > 0 ? $"▼ {snap.RealisticDownTarget:0.00}" : "▼ OPEN DROP", monoFmt, new SharpDX.RectangleF(px + halfW + 16f, cy + 4f, halfW - 14f, 15f), bearB);
                target.DrawText(snap.RealisticDownTarget > 0 ? $"-{(snap.LastPrice - snap.RealisticDownTarget):0.0}pt  •  {snap.RealisticDownTargetLabel}" : "NO WALL IN 45pt", microFmt, new SharpDX.RectangleF(px + halfW + 16f, cy + 19f, halfW - 14f, 12f), mutedB);
                if (!string.IsNullOrEmpty(room))
                    target.DrawText(room, microFmt, new RectangleF(px, cy + 35f, pw, 13f), mutedB, DrawTextOptions.Clip);
            }
        }

        private void RecordHudAdvisory(ContextBrainSnapshot snapshot, string advisory, string room)
        {
            if (_wireAuditQueue == null) return;
            string key = $"{_currentBarIdx}|{snapshot.ActionBadge}|{advisory}|{room}|{snapshot.ActiveSetupBanner}|{snapshot.LastL2EventText}";
            if (string.Equals(key, _lastHudAuditKey, StringComparison.Ordinal)) return;
            _lastHudAuditKey = key;
            QueueWire(new WireAuditRow
            {
                Kind = "Hud", MarketTime = snapshot.MarketTime, Bar = _currentBarIdx, Price = snapshot.LastPrice,
                Operation = snapshot.ActionBadge, Text = advisory, Detail = room
            });
        }

        private void GetHudAdvisory(ContextBrainSnapshot snapshot, out string advisory, out string room)
        {
            advisory = snapshot.ActionDetail ?? string.Empty;
            room = null;
            var effort = _lastEffortSignal;
            if (effort != null && _currentBarIdx - effort.Bar <= 2 && effort.SessionStart == _sessionStartBarIdx)
            {
                int side = Math.Sign(effort.EffortScore);
                string direction = side > 0 ? "Long" : "Short";
                string status = snapshot.AllowedDirection == -side ? "Countertrend " + direction
                    : snapshot.AllowedDirection == side ? "Aligned " + direction
                    : snapshot.AllowedDirection == 0 ? "Wait · " + direction : direction;
                advisory = status + " · " + effort.EffortLabel.Split('·')[0].TrimEnd();
                if (effort.ExperimentalBboStatus == "Confirmed") advisory += "  BBO";
                room = TapeAdvisory(_latestReview?.Tape) ?? _latestReview?.DeltaResponse ?? (effort.FollowEvent == null ? _latestReview?.Auction
                    : $"{effort.FollowEvent} · {effort.FollowResult ?? "Tracking"} · +{effort.FavorableTicks:0}/−{effort.AdverseTicks:0}t");
                return;
            }
            var review = _latestReview;
            if (review != null)
            {
                room = UseEffortDeltaProfile && (review.LowerProfileDelta != 0 || review.UpperProfileDelta != 0)
                    ? $"Session Δ near bar low {review.LowerProfileDelta:+0;-0;0} / high {review.UpperProfileDelta:+0;-0;0}"
                    : review.Auction;
                if (review.DeltaResponse != null) room = review.DeltaResponse;
                if (TapeAdvisory(review.Tape) is string tapeRead)
                {
                    room = tapeRead;
                    return;
                }
                string heavy = review.HeavyBid > 0 && review.HeavyAsk > 0 ? $"Heavy B {review.HeavyBid:N0} / A {review.HeavyAsk:N0}"
                    : review.HeavyBid > 0 ? $"Heavy Bid {review.HeavyBid:N0}" : review.HeavyAsk > 0 ? $"Heavy Ask {review.HeavyAsk:N0}" : null;
                if (!string.IsNullOrEmpty(review.Read) && Math.Abs(snapshot.LastPrice - review.Level) <= 12 * TickSize)
                {
                    string direction = review.RawSignal > 0 ? "▲ " : review.RawSignal < 0 ? "▼ " : string.Empty;
                    advisory = direction + review.Read;
                    room = $"{review.Zone} {review.Level:0.00} · B {review.BuyAtLevel:N0}/S {review.SellAtLevel:N0} · {heavy ?? (review.DepthValid ? "L2 sampled" : "L2 N/A")}";
                    return;
                }
                if (review.HvnPeak > 0 && snapshot.LastPrice >= review.HvnLow - 8 * TickSize &&
                    snapshot.LastPrice <= review.HvnHigh + 8 * TickSize)
                {
                    room = $"HVN {review.HvnLow:0.00}–{review.HvnHigh:0.00} · {heavy ?? (review.HvnTouched ? "first retest" : "near price")}";
                }
                else if (heavy != null) room = heavy;
            }
            if (snapshot.LastPrice <= 0 || snapshot.AllowedDirection == 0) return;

            double price = snapshot.LastPrice;
            double bottom = 0, top = 0, nearest = 8 * TickSize;
            int firstTouch = -1, hold = -1;
            bool bull = false;
            string label = null;

            lock (_visualLock)
            {
                foreach (var zone in _saturationZones)
                    Consider(zone.BottomPrice, zone.TopPrice, zone.IsBull, zone.FirstTouchBar, zone.HoldBar, zone.BaseLabel);
                foreach (var zone in _activeImbalanceZones)
                    Consider(zone.BottomPrice, zone.TopPrice, zone.IsBull, zone.FirstTouchBar, zone.HoldBar, "STACK");
            }

            if (label == null) return;
            advisory = firstTouch < 0 ? $"WATCH · {label} first test"
                : hold < 0 ? $"WAIT · {label} response" : $"WATCH · {label} held";
            double entry = bull ? top : bottom;
            double target = bull ? snapshot.RealisticUpTarget : snapshot.RealisticDownTarget;
            double available = bull ? target - entry : entry - target;
            string source = bull ? snapshot.RealisticUpTargetLabel : snapshot.RealisticDownTargetLabel;
            string opposite = target > 0 && available > 0 ? $"{available:0.00}pt to {source}" : "No mapped target";
            if (string.IsNullOrEmpty(room))
                room = $"Zone edge {entry:0.00} · Far edge {(bull ? bottom : top):0.00} · {opposite}";

            void Consider(double low, double high, bool isBull, int touched, int held, string name)
            {
                if (snapshot.AllowedDirection != 2 && snapshot.AllowedDirection != (isBull ? 1 : -1)) return;
                double distance = Math.Max(0, Math.Max(low - price, price - high));
                if (distance > nearest) return;
                nearest = distance;
                bottom = low; top = high; bull = isBull; firstTouch = touched; hold = held; label = name;
            }
        }
        #endregion
    }
}

#region NinjaScript generated code. Neither change nor remove.

namespace NinjaTrader.NinjaScript.Indicators
{
	public partial class Indicator : NinjaTrader.Gui.NinjaScript.IndicatorRenderBase
	{
		private OrderFlowContextBrain[] cacheOrderFlowContextBrain;
		public OrderFlowContextBrain OrderFlowContextBrain(bool showHud, bool showHistoricalHeatmap, bool showAtasFullDom, bool showLiquidityMarkers, bool showPersistentZones, bool enableZoneReactions, bool enableAuto50Retest, bool enable50RetestOnBos, bool showStopRuns, bool showStopProfile, bool showIcebergs, bool showHeatmapEvents, bool showHistoricalLevels, bool showChochBosPills, bool showSweepIcons, bool showAggSweepChevrons, HeatmapVisualStyle heatmapStyle, bool renderBehindCandles, bool autoPercentileCutoff, double lowerCutoffPercentile, double upperCutoffPercentile, bool enableGaussianSmoothing, int heatmapOpacityPct, int heatmapRangeTicks, int atasDomMaxWidthPx, int maxLiquidityMarkers, ContextBrainHudCorner hudCorner, bool performanceMode, bool enableHeatmapDiskCache, int nyOpenTimeHHmmss, double valueAreaPercent, int microBalanceLookback, double microBalanceMaxPts, double minChochImpulsePts, double absorptionVolMultiplier, double absorptionClusterPct, int absorptionCvdLookback, int swingStrength, int minBosDelta, int cvdFreightTrainSurge, int maxL2ScanTicks, int adaptiveWallFloor, double adaptiveWallMultiplier, int icebergMinContracts, double icebergRatio, int stopRunMinVolume, int stopRunMinTicks, double minScalpTargetPts, double maxScalpTargetPts)
		{
			return OrderFlowContextBrain(Input, showHud, showHistoricalHeatmap, showAtasFullDom, showLiquidityMarkers, showPersistentZones, enableZoneReactions, enableAuto50Retest, enable50RetestOnBos, showStopRuns, showStopProfile, showIcebergs, showHeatmapEvents, showHistoricalLevels, showChochBosPills, showSweepIcons, showAggSweepChevrons, heatmapStyle, renderBehindCandles, autoPercentileCutoff, lowerCutoffPercentile, upperCutoffPercentile, enableGaussianSmoothing, heatmapOpacityPct, heatmapRangeTicks, atasDomMaxWidthPx, maxLiquidityMarkers, hudCorner, performanceMode, enableHeatmapDiskCache, nyOpenTimeHHmmss, valueAreaPercent, microBalanceLookback, microBalanceMaxPts, minChochImpulsePts, absorptionVolMultiplier, absorptionClusterPct, absorptionCvdLookback, swingStrength, minBosDelta, cvdFreightTrainSurge, maxL2ScanTicks, adaptiveWallFloor, adaptiveWallMultiplier, icebergMinContracts, icebergRatio, stopRunMinVolume, stopRunMinTicks, minScalpTargetPts, maxScalpTargetPts);
		}

		public OrderFlowContextBrain OrderFlowContextBrain(ISeries<double> input, bool showHud, bool showHistoricalHeatmap, bool showAtasFullDom, bool showLiquidityMarkers, bool showPersistentZones, bool enableZoneReactions, bool enableAuto50Retest, bool enable50RetestOnBos, bool showStopRuns, bool showStopProfile, bool showIcebergs, bool showHeatmapEvents, bool showHistoricalLevels, bool showChochBosPills, bool showSweepIcons, bool showAggSweepChevrons, HeatmapVisualStyle heatmapStyle, bool renderBehindCandles, bool autoPercentileCutoff, double lowerCutoffPercentile, double upperCutoffPercentile, bool enableGaussianSmoothing, int heatmapOpacityPct, int heatmapRangeTicks, int atasDomMaxWidthPx, int maxLiquidityMarkers, ContextBrainHudCorner hudCorner, bool performanceMode, bool enableHeatmapDiskCache, int nyOpenTimeHHmmss, double valueAreaPercent, int microBalanceLookback, double microBalanceMaxPts, double minChochImpulsePts, double absorptionVolMultiplier, double absorptionClusterPct, int absorptionCvdLookback, int swingStrength, int minBosDelta, int cvdFreightTrainSurge, int maxL2ScanTicks, int adaptiveWallFloor, double adaptiveWallMultiplier, int icebergMinContracts, double icebergRatio, int stopRunMinVolume, int stopRunMinTicks, double minScalpTargetPts, double maxScalpTargetPts)
		{
			if (cacheOrderFlowContextBrain != null)
				for (int idx = 0; idx < cacheOrderFlowContextBrain.Length; idx++)
					if (cacheOrderFlowContextBrain[idx] != null && cacheOrderFlowContextBrain[idx].ShowHud == showHud && cacheOrderFlowContextBrain[idx].ShowHistoricalHeatmap == showHistoricalHeatmap && cacheOrderFlowContextBrain[idx].ShowAtasFullDom == showAtasFullDom && cacheOrderFlowContextBrain[idx].ShowLiquidityMarkers == showLiquidityMarkers && cacheOrderFlowContextBrain[idx].ShowPersistentZones == showPersistentZones && cacheOrderFlowContextBrain[idx].EnableZoneReactions == enableZoneReactions && cacheOrderFlowContextBrain[idx].EnableAuto50Retest == enableAuto50Retest && cacheOrderFlowContextBrain[idx].Enable50RetestOnBos == enable50RetestOnBos && cacheOrderFlowContextBrain[idx].ShowStopRuns == showStopRuns && cacheOrderFlowContextBrain[idx].ShowStopProfile == showStopProfile && cacheOrderFlowContextBrain[idx].ShowIcebergs == showIcebergs && cacheOrderFlowContextBrain[idx].ShowHeatmapEvents == showHeatmapEvents && cacheOrderFlowContextBrain[idx].ShowHistoricalLevels == showHistoricalLevels && cacheOrderFlowContextBrain[idx].ShowChochBosPills == showChochBosPills && cacheOrderFlowContextBrain[idx].ShowSweepIcons == showSweepIcons && cacheOrderFlowContextBrain[idx].ShowAggSweepChevrons == showAggSweepChevrons && cacheOrderFlowContextBrain[idx].HeatmapStyle == heatmapStyle && cacheOrderFlowContextBrain[idx].RenderBehindCandles == renderBehindCandles && cacheOrderFlowContextBrain[idx].AutoPercentileCutoff == autoPercentileCutoff && cacheOrderFlowContextBrain[idx].LowerCutoffPercentile == lowerCutoffPercentile && cacheOrderFlowContextBrain[idx].UpperCutoffPercentile == upperCutoffPercentile && cacheOrderFlowContextBrain[idx].EnableGaussianSmoothing == enableGaussianSmoothing && cacheOrderFlowContextBrain[idx].HeatmapOpacityPct == heatmapOpacityPct && cacheOrderFlowContextBrain[idx].HeatmapRangeTicks == heatmapRangeTicks && cacheOrderFlowContextBrain[idx].AtasDomMaxWidthPx == atasDomMaxWidthPx && cacheOrderFlowContextBrain[idx].MaxLiquidityMarkers == maxLiquidityMarkers && cacheOrderFlowContextBrain[idx].HudCorner == hudCorner && cacheOrderFlowContextBrain[idx].PerformanceMode == performanceMode && cacheOrderFlowContextBrain[idx].EnableHeatmapDiskCache == enableHeatmapDiskCache && cacheOrderFlowContextBrain[idx].NyOpenTimeHHmmss == nyOpenTimeHHmmss && cacheOrderFlowContextBrain[idx].ValueAreaPercent == valueAreaPercent && cacheOrderFlowContextBrain[idx].MicroBalanceLookback == microBalanceLookback && cacheOrderFlowContextBrain[idx].MicroBalanceMaxPts == microBalanceMaxPts && cacheOrderFlowContextBrain[idx].MinChochImpulsePts == minChochImpulsePts && cacheOrderFlowContextBrain[idx].AbsorptionVolMultiplier == absorptionVolMultiplier && cacheOrderFlowContextBrain[idx].AbsorptionClusterPct == absorptionClusterPct && cacheOrderFlowContextBrain[idx].AbsorptionCvdLookback == absorptionCvdLookback && cacheOrderFlowContextBrain[idx].SwingStrength == swingStrength && cacheOrderFlowContextBrain[idx].MinBosDelta == minBosDelta && cacheOrderFlowContextBrain[idx].CvdFreightTrainSurge == cvdFreightTrainSurge && cacheOrderFlowContextBrain[idx].MaxL2ScanTicks == maxL2ScanTicks && cacheOrderFlowContextBrain[idx].AdaptiveWallFloor == adaptiveWallFloor && cacheOrderFlowContextBrain[idx].AdaptiveWallMultiplier == adaptiveWallMultiplier && cacheOrderFlowContextBrain[idx].IcebergMinContracts == icebergMinContracts && cacheOrderFlowContextBrain[idx].IcebergRatio == icebergRatio && cacheOrderFlowContextBrain[idx].StopRunMinVolume == stopRunMinVolume && cacheOrderFlowContextBrain[idx].StopRunMinTicks == stopRunMinTicks && cacheOrderFlowContextBrain[idx].MinScalpTargetPts == minScalpTargetPts && cacheOrderFlowContextBrain[idx].MaxScalpTargetPts == maxScalpTargetPts && cacheOrderFlowContextBrain[idx].EqualsInput(input))
						return cacheOrderFlowContextBrain[idx];
			return CacheIndicator<OrderFlowContextBrain>(new OrderFlowContextBrain(){ ShowHud = showHud, ShowHistoricalHeatmap = showHistoricalHeatmap, ShowAtasFullDom = showAtasFullDom, ShowLiquidityMarkers = showLiquidityMarkers, ShowPersistentZones = showPersistentZones, EnableZoneReactions = enableZoneReactions, EnableAuto50Retest = enableAuto50Retest, Enable50RetestOnBos = enable50RetestOnBos, ShowStopRuns = showStopRuns, ShowStopProfile = showStopProfile, ShowIcebergs = showIcebergs, ShowHeatmapEvents = showHeatmapEvents, ShowHistoricalLevels = showHistoricalLevels, ShowChochBosPills = showChochBosPills, ShowSweepIcons = showSweepIcons, ShowAggSweepChevrons = showAggSweepChevrons, HeatmapStyle = heatmapStyle, RenderBehindCandles = renderBehindCandles, AutoPercentileCutoff = autoPercentileCutoff, LowerCutoffPercentile = lowerCutoffPercentile, UpperCutoffPercentile = upperCutoffPercentile, EnableGaussianSmoothing = enableGaussianSmoothing, HeatmapOpacityPct = heatmapOpacityPct, HeatmapRangeTicks = heatmapRangeTicks, AtasDomMaxWidthPx = atasDomMaxWidthPx, MaxLiquidityMarkers = maxLiquidityMarkers, HudCorner = hudCorner, PerformanceMode = performanceMode, EnableHeatmapDiskCache = enableHeatmapDiskCache, NyOpenTimeHHmmss = nyOpenTimeHHmmss, ValueAreaPercent = valueAreaPercent, MicroBalanceLookback = microBalanceLookback, MicroBalanceMaxPts = microBalanceMaxPts, MinChochImpulsePts = minChochImpulsePts, AbsorptionVolMultiplier = absorptionVolMultiplier, AbsorptionClusterPct = absorptionClusterPct, AbsorptionCvdLookback = absorptionCvdLookback, SwingStrength = swingStrength, MinBosDelta = minBosDelta, CvdFreightTrainSurge = cvdFreightTrainSurge, MaxL2ScanTicks = maxL2ScanTicks, AdaptiveWallFloor = adaptiveWallFloor, AdaptiveWallMultiplier = adaptiveWallMultiplier, IcebergMinContracts = icebergMinContracts, IcebergRatio = icebergRatio, StopRunMinVolume = stopRunMinVolume, StopRunMinTicks = stopRunMinTicks, MinScalpTargetPts = minScalpTargetPts, MaxScalpTargetPts = maxScalpTargetPts }, input, ref cacheOrderFlowContextBrain);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.OrderFlowContextBrain OrderFlowContextBrain(bool showHud, bool showHistoricalHeatmap, bool showAtasFullDom, bool showLiquidityMarkers, bool showPersistentZones, bool enableZoneReactions, bool enableAuto50Retest, bool enable50RetestOnBos, bool showStopRuns, bool showStopProfile, bool showIcebergs, bool showHeatmapEvents, bool showHistoricalLevels, bool showChochBosPills, bool showSweepIcons, bool showAggSweepChevrons, HeatmapVisualStyle heatmapStyle, bool renderBehindCandles, bool autoPercentileCutoff, double lowerCutoffPercentile, double upperCutoffPercentile, bool enableGaussianSmoothing, int heatmapOpacityPct, int heatmapRangeTicks, int atasDomMaxWidthPx, int maxLiquidityMarkers, ContextBrainHudCorner hudCorner, bool performanceMode, bool enableHeatmapDiskCache, int nyOpenTimeHHmmss, double valueAreaPercent, int microBalanceLookback, double microBalanceMaxPts, double minChochImpulsePts, double absorptionVolMultiplier, double absorptionClusterPct, int absorptionCvdLookback, int swingStrength, int minBosDelta, int cvdFreightTrainSurge, int maxL2ScanTicks, int adaptiveWallFloor, double adaptiveWallMultiplier, int icebergMinContracts, double icebergRatio, int stopRunMinVolume, int stopRunMinTicks, double minScalpTargetPts, double maxScalpTargetPts)
		{
			return indicator.OrderFlowContextBrain(Input, showHud, showHistoricalHeatmap, showAtasFullDom, showLiquidityMarkers, showPersistentZones, enableZoneReactions, enableAuto50Retest, enable50RetestOnBos, showStopRuns, showStopProfile, showIcebergs, showHeatmapEvents, showHistoricalLevels, showChochBosPills, showSweepIcons, showAggSweepChevrons, heatmapStyle, renderBehindCandles, autoPercentileCutoff, lowerCutoffPercentile, upperCutoffPercentile, enableGaussianSmoothing, heatmapOpacityPct, heatmapRangeTicks, atasDomMaxWidthPx, maxLiquidityMarkers, hudCorner, performanceMode, enableHeatmapDiskCache, nyOpenTimeHHmmss, valueAreaPercent, microBalanceLookback, microBalanceMaxPts, minChochImpulsePts, absorptionVolMultiplier, absorptionClusterPct, absorptionCvdLookback, swingStrength, minBosDelta, cvdFreightTrainSurge, maxL2ScanTicks, adaptiveWallFloor, adaptiveWallMultiplier, icebergMinContracts, icebergRatio, stopRunMinVolume, stopRunMinTicks, minScalpTargetPts, maxScalpTargetPts);
		}

		public Indicators.OrderFlowContextBrain OrderFlowContextBrain(ISeries<double> input , bool showHud, bool showHistoricalHeatmap, bool showAtasFullDom, bool showLiquidityMarkers, bool showPersistentZones, bool enableZoneReactions, bool enableAuto50Retest, bool enable50RetestOnBos, bool showStopRuns, bool showStopProfile, bool showIcebergs, bool showHeatmapEvents, bool showHistoricalLevels, bool showChochBosPills, bool showSweepIcons, bool showAggSweepChevrons, HeatmapVisualStyle heatmapStyle, bool renderBehindCandles, bool autoPercentileCutoff, double lowerCutoffPercentile, double upperCutoffPercentile, bool enableGaussianSmoothing, int heatmapOpacityPct, int heatmapRangeTicks, int atasDomMaxWidthPx, int maxLiquidityMarkers, ContextBrainHudCorner hudCorner, bool performanceMode, bool enableHeatmapDiskCache, int nyOpenTimeHHmmss, double valueAreaPercent, int microBalanceLookback, double microBalanceMaxPts, double minChochImpulsePts, double absorptionVolMultiplier, double absorptionClusterPct, int absorptionCvdLookback, int swingStrength, int minBosDelta, int cvdFreightTrainSurge, int maxL2ScanTicks, int adaptiveWallFloor, double adaptiveWallMultiplier, int icebergMinContracts, double icebergRatio, int stopRunMinVolume, int stopRunMinTicks, double minScalpTargetPts, double maxScalpTargetPts)
		{
			return indicator.OrderFlowContextBrain(input, showHud, showHistoricalHeatmap, showAtasFullDom, showLiquidityMarkers, showPersistentZones, enableZoneReactions, enableAuto50Retest, enable50RetestOnBos, showStopRuns, showStopProfile, showIcebergs, showHeatmapEvents, showHistoricalLevels, showChochBosPills, showSweepIcons, showAggSweepChevrons, heatmapStyle, renderBehindCandles, autoPercentileCutoff, lowerCutoffPercentile, upperCutoffPercentile, enableGaussianSmoothing, heatmapOpacityPct, heatmapRangeTicks, atasDomMaxWidthPx, maxLiquidityMarkers, hudCorner, performanceMode, enableHeatmapDiskCache, nyOpenTimeHHmmss, valueAreaPercent, microBalanceLookback, microBalanceMaxPts, minChochImpulsePts, absorptionVolMultiplier, absorptionClusterPct, absorptionCvdLookback, swingStrength, minBosDelta, cvdFreightTrainSurge, maxL2ScanTicks, adaptiveWallFloor, adaptiveWallMultiplier, icebergMinContracts, icebergRatio, stopRunMinVolume, stopRunMinTicks, minScalpTargetPts, maxScalpTargetPts);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.OrderFlowContextBrain OrderFlowContextBrain(bool showHud, bool showHistoricalHeatmap, bool showAtasFullDom, bool showLiquidityMarkers, bool showPersistentZones, bool enableZoneReactions, bool enableAuto50Retest, bool enable50RetestOnBos, bool showStopRuns, bool showStopProfile, bool showIcebergs, bool showHeatmapEvents, bool showHistoricalLevels, bool showChochBosPills, bool showSweepIcons, bool showAggSweepChevrons, HeatmapVisualStyle heatmapStyle, bool renderBehindCandles, bool autoPercentileCutoff, double lowerCutoffPercentile, double upperCutoffPercentile, bool enableGaussianSmoothing, int heatmapOpacityPct, int heatmapRangeTicks, int atasDomMaxWidthPx, int maxLiquidityMarkers, ContextBrainHudCorner hudCorner, bool performanceMode, bool enableHeatmapDiskCache, int nyOpenTimeHHmmss, double valueAreaPercent, int microBalanceLookback, double microBalanceMaxPts, double minChochImpulsePts, double absorptionVolMultiplier, double absorptionClusterPct, int absorptionCvdLookback, int swingStrength, int minBosDelta, int cvdFreightTrainSurge, int maxL2ScanTicks, int adaptiveWallFloor, double adaptiveWallMultiplier, int icebergMinContracts, double icebergRatio, int stopRunMinVolume, int stopRunMinTicks, double minScalpTargetPts, double maxScalpTargetPts)
		{
			return indicator.OrderFlowContextBrain(Input, showHud, showHistoricalHeatmap, showAtasFullDom, showLiquidityMarkers, showPersistentZones, enableZoneReactions, enableAuto50Retest, enable50RetestOnBos, showStopRuns, showStopProfile, showIcebergs, showHeatmapEvents, showHistoricalLevels, showChochBosPills, showSweepIcons, showAggSweepChevrons, heatmapStyle, renderBehindCandles, autoPercentileCutoff, lowerCutoffPercentile, upperCutoffPercentile, enableGaussianSmoothing, heatmapOpacityPct, heatmapRangeTicks, atasDomMaxWidthPx, maxLiquidityMarkers, hudCorner, performanceMode, enableHeatmapDiskCache, nyOpenTimeHHmmss, valueAreaPercent, microBalanceLookback, microBalanceMaxPts, minChochImpulsePts, absorptionVolMultiplier, absorptionClusterPct, absorptionCvdLookback, swingStrength, minBosDelta, cvdFreightTrainSurge, maxL2ScanTicks, adaptiveWallFloor, adaptiveWallMultiplier, icebergMinContracts, icebergRatio, stopRunMinVolume, stopRunMinTicks, minScalpTargetPts, maxScalpTargetPts);
		}

		public Indicators.OrderFlowContextBrain OrderFlowContextBrain(ISeries<double> input , bool showHud, bool showHistoricalHeatmap, bool showAtasFullDom, bool showLiquidityMarkers, bool showPersistentZones, bool enableZoneReactions, bool enableAuto50Retest, bool enable50RetestOnBos, bool showStopRuns, bool showStopProfile, bool showIcebergs, bool showHeatmapEvents, bool showHistoricalLevels, bool showChochBosPills, bool showSweepIcons, bool showAggSweepChevrons, HeatmapVisualStyle heatmapStyle, bool renderBehindCandles, bool autoPercentileCutoff, double lowerCutoffPercentile, double upperCutoffPercentile, bool enableGaussianSmoothing, int heatmapOpacityPct, int heatmapRangeTicks, int atasDomMaxWidthPx, int maxLiquidityMarkers, ContextBrainHudCorner hudCorner, bool performanceMode, bool enableHeatmapDiskCache, int nyOpenTimeHHmmss, double valueAreaPercent, int microBalanceLookback, double microBalanceMaxPts, double minChochImpulsePts, double absorptionVolMultiplier, double absorptionClusterPct, int absorptionCvdLookback, int swingStrength, int minBosDelta, int cvdFreightTrainSurge, int maxL2ScanTicks, int adaptiveWallFloor, double adaptiveWallMultiplier, int icebergMinContracts, double icebergRatio, int stopRunMinVolume, int stopRunMinTicks, double minScalpTargetPts, double maxScalpTargetPts)
		{
			return indicator.OrderFlowContextBrain(input, showHud, showHistoricalHeatmap, showAtasFullDom, showLiquidityMarkers, showPersistentZones, enableZoneReactions, enableAuto50Retest, enable50RetestOnBos, showStopRuns, showStopProfile, showIcebergs, showHeatmapEvents, showHistoricalLevels, showChochBosPills, showSweepIcons, showAggSweepChevrons, heatmapStyle, renderBehindCandles, autoPercentileCutoff, lowerCutoffPercentile, upperCutoffPercentile, enableGaussianSmoothing, heatmapOpacityPct, heatmapRangeTicks, atasDomMaxWidthPx, maxLiquidityMarkers, hudCorner, performanceMode, enableHeatmapDiskCache, nyOpenTimeHHmmss, valueAreaPercent, microBalanceLookback, microBalanceMaxPts, minChochImpulsePts, absorptionVolMultiplier, absorptionClusterPct, absorptionCvdLookback, swingStrength, minBosDelta, cvdFreightTrainSurge, maxL2ScanTicks, adaptiveWallFloor, adaptiveWallMultiplier, icebergMinContracts, icebergRatio, stopRunMinVolume, stopRunMinTicks, minScalpTargetPts, maxScalpTargetPts);
		}
	}
}

#endregion
