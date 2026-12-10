#region Using declarations
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.ComponentModel.DataAnnotations;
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
using SharpDX.Direct2D1;
using Brush = System.Windows.Media.Brush;
using SolidColorBrush = System.Windows.Media.SolidColorBrush;
#endregion

public enum SniperExecutionMode
{
    SniperAtZone,           // Zero-lag reversal at Effort Zone, Front-Run, or Liquidity Sweep (Best for NQ 40-Range)
    HybridZoneAndExtremes,  // Zero-lag at Zone/Sweep; requires Velocity Turn + VWAP Band outside
    ConfirmedHook           // Waits for Kinematic Velocity turn confirmation
}

public enum SniperSignalProfile
{
    SniperStrict,   // Max precision: A/A+ CVD only, Abs>=140, Max 2 zone touches, EMA bias guard, strict new-extreme cooldown
    Balanced,       // Medium filter: A/A+ CVD, Abs>=100, Max 3 zone touches, EMA as score bonus only
    ManualArming,   // Flexible for manual semi-auto arming: unlimited zone touches, Abs>=60
    Custom          // Unlocks Group 6 Custom Profile Overrides for manual tuning & Strategy Analyzer optimization
}

namespace NinjaTrader.NinjaScript.Indicators
{
    [Description("All-in-One Order Flow Engine: Deep Effort Zones + Zone-Origin CVD Divergence + Live Forming-Bar Pre-Close Evaluator + NQ Footprint Confluence.")]
    public class OrderFlowSniperEngine : Indicator
    {
        #region Internal Helper Classes
        [Flags]
        internal enum ContextZones
        {
            None = 0, Absorption = 1, Imbalance = 2, Hvn = 4, Retest50 = 8,
            Vwap = 16, VwapBand = 32, AnchoredVwap = 64, ProfilePoc = 128, ProfileVah = 256, ProfileVal = 512, DeltaProfile = 1024, TapeProgress = 2048
        }

        internal sealed class CandidateAudit
        {
            internal int Direction, Score, ZonePoints, CvdPoints, PatternPoints, ExtraPoints;
            internal string Pattern, Sources, Decision, CvdSource;
            internal int? CvdDetectionBar;
            internal double Favorable, Adverse;
            internal int ObservedBars;
            internal string FirstBarrier;
        }

        internal sealed class CvdAuditEvent
        {
            internal int DetectionBar, ReferenceBar, Direction, Tier;
            internal DateTime Time;
            internal string Source;
            internal double ReferencePrice, CurrentPrice, ReferenceCvd, CurrentCvd;
        }

        internal int CvdAuditBar => _cvdAuditBar;
        internal readonly List<CvdAuditEvent> CvdAuditEvents = new List<CvdAuditEvent>();
        private bool _captureClosedCvd;
        private int _cvdAuditBar = -1;

        private int RecordCvd(int tier, bool bull, string source, int referenceBar, double referencePrice,
            double currentPrice, double referenceCvd, double currentCvd)
        {
            if (_captureClosedCvd)
                CvdAuditEvents.Add(new CvdAuditEvent
                {
                    DetectionBar = CurrentBar, ReferenceBar = referenceBar, Time = Time[0],
                    Direction = bull ? 1 : -1, Tier = tier, Source = source,
                    ReferencePrice = referencePrice, CurrentPrice = currentPrice,
                    ReferenceCvd = referenceCvd, CurrentCvd = currentCvd
                });
            return tier;
        }

        internal bool CollectCandidateAudit { get; set; }
        internal CandidateAudit BullAudit { get; private set; }
        internal CandidateAudit BearAudit { get; private set; }

        internal bool HostedByContextBrain { get; set; }
        internal string HostedSignalLabel { get; private set; }
        private int _pendingContextBar = -1;
        private Action<ContextZones, ContextZones, bool?, bool?> _pendingContextEvaluation;

        internal void EvaluateContextBar(int bar, ContextZones bull, ContextZones bear, bool? bullStack, bool? bearStack)
        {
            Update(bar, 0);
            HostedSignalLabel = null;
            BullAudit = BearAudit = null;
            if (_pendingContextBar != bar) return;
            var evaluate = _pendingContextEvaluation;
            _pendingContextEvaluation = null;
            evaluate?.Invoke(bull, bear, bullStack, bearStack);
        }

        private bool _effortZonesChanged = true;
        private EffortZoneItem[] _effortZoneSnapshot = Array.Empty<EffortZoneItem>();

        internal EffortZoneItem[] GetEffortZoneSnapshot()
        {
            if (!_effortZonesChanged) return _effortZoneSnapshot;
            _effortZoneSnapshot = _zones.AsEnumerable()
                .Reverse()
                .Select(z => new EffortZoneItem(z.StartBar, z.Bottom, z.Top, z.IsBullish, 0, 0) { EndBar = z.EndBar })
                .ToArray();
            _effortZonesChanged = false;
            return _effortZoneSnapshot;
        }

        internal class EffortZoneItem
        {
            public int StartBar { get; }
            public double Bottom { get; }
            public double Top { get; }
            public bool IsBullish { get; }
            public int EndBar { get; set; }
            public int TouchCount { get; set; }
            public int LastTouchBar { get; set; }
            public double OriginRawCvdHigh { get; }
            public double OriginRawCvdLow { get; }

            public EffortZoneItem(int startBar, double bottom, double top, bool isBullish, double originRawCvdHigh, double originRawCvdLow)
            {
                StartBar         = startBar;
                Bottom           = bottom;
                Top              = top;
                IsBullish        = isBullish;
                EndBar           = -1;
                TouchCount       = 0;
                LastTouchBar     = -1;
                OriginRawCvdHigh = originRawCvdHigh;
                OriginRawCvdLow  = originRawCvdLow;
            }
        }

        private class CvdSwingItem
        {
            public int BarIdx;
            public double Price;
            public double Cvd;
            public bool IsMacro;
        }
        #endregion

        #region Constants & Variables
        private const int EmaPeriod              = 20;
        private const double EmaAlpha            = 0.0952380952380952380952380952;
        private const int MinStreak              = 2;
        private const int MaxZoneBars            = 20;
        private const double MinEffortPct        = 10.0;
        private const double MaxEffortPct        = 40.0;
        private const double MaxDeltaPerBodyTick = 14.0;
        private const int MaxCandleSeconds       = 45;

        private readonly List<EffortZoneItem> _zones = new List<EffortZoneItem>();
        private int _streak;
        private bool _lastDeltaPositive;
        private bool _collecting;
        private bool _zoneIsBullish;
        private double _runHigh;
        private double _runLow;
        private double _emaValue;
        private double _prevEmaValue;
        private int _emaSamples;

        // Session-reset CVD (for local/macro swing divergence)
        private Series<double> _cvdHigh;
        private Series<double> _cvdLow;
        private Series<double> _cvdClose;

        // Continuous non-resetting CVD (for infinite-extension Zone-Origin CVD Divergence across any distance/session)
        private Series<double> _rawCvdHigh;
        private Series<double> _rawCvdLow;
        private Series<double> _rawCvdClose;

        private List<CvdSwingItem> _swingHighs;
        private List<CvdSwingItem> _swingLows;

        // Native Session VWAP state
        private double _vwapSumPV;
        private double _vwapSumV;
        private double _vwapSumP2V;
        private double _lastUpperBand;
        private double _lastLowerBand;
        private double _lastExtremeUpper;
        private double _lastExtremeLower;

        private ATR _atr;
        private Bollinger _bb;
        private RSI _baseRsi;
        private Series<double> _rsiMomentum;
        private EMA _smooth1;
        private EMA _smooth2;
        private EMA _signalLine;

        // Echo & Extreme Cooldown trackers
        private int _lastBullSigBar;
        private double _lastBullSigLow;
        private string _lastBullSigKey;

        private int _lastBearSigBar;
        private double _lastBearSigHigh;
        private string _lastBearSigKey;

        // Resolved active profile settings
        private int _effMinCvdTier;
        private int _effAbsMinCvd;
        private int _effMaxZoneTouches;
        private bool _effUseEmaBias;
        private bool _effStrictExtremeCooldown;
        private int _effCvdSyncBars;

        // Public Output Series for Automation Strategy
        private Series<int> _zoneSignal;
        private Series<int> _cvdSignal;
        private Series<int> _masterSignal;
        private Series<int> _confluenceScore;

        private NinjaTrader.Gui.Tools.SimpleFont _labelFont;
        private Brush _bullColor   = Brushes.Cyan;
        private Brush _bearColor   = Brushes.Magenta;
        private Brush _sniperColor = Brushes.Gold;
        #endregion

        #region Public Automation Series
        [Browsable(false)]
        [XmlIgnore]
        public Series<int> MasterSignal => _masterSignal;

        [Browsable(false)]
        [XmlIgnore]
        public Series<int> ConfluenceScore => _confluenceScore;

        [Browsable(false)]
        [XmlIgnore]
        public Series<int> ZoneSignal => _zoneSignal;

        [Browsable(false)]
        [XmlIgnore]
        public Series<int> CvdSignal => _cvdSignal;
        #endregion

        #region Properties (Exact 46 NinjaScriptProperties - synced 1:1 with OrderFlowSniperStrategy)
        // --- 1. Strategy Engine (11 properties: #1 - #11) ---
        [NinjaScriptProperty]
        [Display(Name = "1. Signal Quality Profile", Order = 1, GroupName = "1. Strategy Engine")]
        public SniperSignalProfile SignalProfile { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "2. Engine Execution Mode", Order = 2, GroupName = "1. Strategy Engine")]
        public SniperExecutionMode EngineMode { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "3. Strict Effort Zone Gate", Order = 3, GroupName = "1. Strategy Engine")]
        public bool RequireEffortZone { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "4. Require CVD Divergence Only", Order = 4, GroupName = "1. Strategy Engine")]
        public bool RequireCvdDivergence { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "5. Enable Zone-Origin CVD Div", Description = "Compares the retest candle CVD directly against the candle that created the Effort Zone (works even 300+ bars later)", Order = 5, GroupName = "1. Strategy Engine")]
        public bool EnableZoneOriginCvdDiv { get; set; }

        [Range(20, 2000)]
        [NinjaScriptProperty]
        [Display(Name = "6. Zone-Origin Min CVD Spread", Description = "Minimum cumulative delta difference between Zone Creation and Zone Retest", Order = 6, GroupName = "1. Strategy Engine")]
        public int ZoneOriginMinCvdSpread { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "7. Allow A+ Extreme Override (White)", Order = 7, GroupName = "1. Strategy Engine")]
        public bool AllowAPlusExtremeOverride { get; set; }

        [Range(1.0, 3.5)]
        [NinjaScriptProperty]
        [Display(Name = "8. Extreme VWAP StdDev", Order = 8, GroupName = "1. Strategy Engine")]
        public double ExtremeVwapStdDev { get; set; }

        [Range(1, 10)]
        [NinjaScriptProperty]
        [Display(Name = "9. Min Confluence Score (1-10)", Order = 9, GroupName = "1. Strategy Engine")]
        public int MinConfluenceScore { get; set; }

        [Range(0, 15)]
        [NinjaScriptProperty]
        [Display(Name = "10. Anti-Freight-Train Min Seconds", Order = 10, GroupName = "1. Strategy Engine")]
        public int MinFadeBarSeconds { get; set; }

        [Range(0, 12)]
        [NinjaScriptProperty]
        [Display(Name = "11. Same-Direction Cooldown Bars", Order = 11, GroupName = "1. Strategy Engine")]
        public int SameDirCooldownBars { get; set; }

        // --- 2. Effort Zones (8 properties: #12 - #19) ---
        [Range(0, 12)]
        [NinjaScriptProperty]
        [Display(Name = "1. Direct Touch Tolerance (Ticks)", Order = 1, GroupName = "2. Effort Zones")]
        public int DirectTouchToleranceTicks { get; set; }

        [Range(4, 32)]
        [NinjaScriptProperty]
        [Display(Name = "2. Front-Run Proximity Window (Ticks)", Order = 2, GroupName = "2. Effort Zones")]
        public int FrontRunProximityTicks { get; set; }

        [Range(0, 30)]
        [NinjaScriptProperty]
        [Display(Name = "3. Min Zone Age for Front-Run (Bars)", Order = 3, GroupName = "2. Effort Zones")]
        public int MinAgeForFrontRunBars { get; set; }

        [Range(0, 10)]
        [NinjaScriptProperty]
        [Display(Name = "4. Sweep Grace Bars After Cut", Order = 4, GroupName = "2. Effort Zones")]
        public int SweepGraceBars { get; set; }

        [Range(8, 100)]
        [NinjaScriptProperty]
        [Display(Name = "5. Max Sweep Overshoot (Ticks)", Order = 5, GroupName = "2. Effort Zones")]
        public int MaxSweepOvershootTicks { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "6. Extend Zones Until Filled", Order = 6, GroupName = "2. Effort Zones")]
        public bool ExtendZonesInfinitely { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "7. Show Effort Zones", Order = 7, GroupName = "2. Effort Zones")]
        public bool ShowEffortZones { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "8. Show EMA 20 Line", Order = 8, GroupName = "2. Effort Zones")]
        public bool ShowEma20 { get; set; }

        // --- 3. Footprint Patterns (7 properties: #20 - #26) ---
        [Range(10, 2000)]
        [NinjaScriptProperty]
        [Display(Name = "1. Min Delta Effort", Order = 1, GroupName = "3. Footprint Patterns")]
        public int MinDeltaThreshold { get; set; }

        [Range(1.5, 10.0)]
        [NinjaScriptProperty]
        [Display(Name = "2. Diagonal Imbalance Ratio", Order = 2, GroupName = "3. Footprint Patterns")]
        public double ImbalanceRatio { get; set; }

        [Range(0, 25)]
        [NinjaScriptProperty]
        [Display(Name = "3. Exhaustion Max Volume", Order = 3, GroupName = "3. Footprint Patterns")]
        public int ExhaustionPrintMax { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "Enable A: Absorption Trap", Order = 4, GroupName = "3. Footprint Patterns")]
        public bool EnableTrap { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "Enable B: NQ Smart Exhaustion", Order = 5, GroupName = "3. Footprint Patterns")]
        public bool EnableExhaustion { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "Enable C: Brick Wall Wick Absorption", Order = 6, GroupName = "3. Footprint Patterns")]
        public bool EnableBrickWall { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "Enable D: Diagonal Stacked Reversal", Order = 7, GroupName = "3. Footprint Patterns")]
        public bool EnableStacked { get; set; }

        // --- 4. Internal CVD Engine (5 properties: #27 - #31) ---
        [NinjaScriptProperty]
        [Display(Name = "1. Enable Internal CVD Divergence", Order = 1, GroupName = "4. Internal CVD Engine")]
        public bool EnableInternalCvd { get; set; }

        [Range(10, 2000)]
        [NinjaScriptProperty]
        [Display(Name = "2. Classic Min CVD Spread", Order = 2, GroupName = "4. Internal CVD Engine")]
        public int CvdMinSpread { get; set; }

        [Range(40, 5000)]
        [NinjaScriptProperty]
        [Display(Name = "3. Strong CVD Spread (A+ Bonus)", Order = 3, GroupName = "4. Internal CVD Engine")]
        public int CvdStrongSpread { get; set; }

        [Range(10, 150)]
        [NinjaScriptProperty]
        [Display(Name = "4. Macro Lookback Bars", Order = 4, GroupName = "4. Internal CVD Engine")]
        public int CvdMacroLookback { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "5. Draw CVD Dots on Price Chart", Order = 5, GroupName = "4. Internal CVD Engine")]
        public bool ShowCvdDots { get; set; }

        // --- 5. Visuals & Colors (9 properties: #32 - #40) ---
        [NinjaScriptProperty]
        [XmlIgnore]
        [Display(Name = "Bullish Zone Color (Ask)", Order = 1, GroupName = "5. Visuals & Colors")]
        public Brush AskColor { get; set; }

        [Browsable(false)]
        public string AskColorSerializable { get => Serialize.BrushToString(AskColor); set => AskColor = Serialize.StringToBrush(value); }

        [NinjaScriptProperty]
        [XmlIgnore]
        [Display(Name = "Bearish Zone Color (Bid)", Order = 2, GroupName = "5. Visuals & Colors")]
        public Brush BidColor { get; set; }

        [Browsable(false)]
        public string BidColorSerializable { get => Serialize.BrushToString(BidColor); set => BidColor = Serialize.StringToBrush(value); }

        [Range(0, 100)]
        [NinjaScriptProperty]
        [Display(Name = "Zone Opacity", Order = 3, GroupName = "5. Visuals & Colors")]
        public int ZoneOpacity { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "Draw Zone Border", Order = 4, GroupName = "5. Visuals & Colors")]
        public bool DrawBorder { get; set; }

        [Range(1, 10)]
        [NinjaScriptProperty]
        [Display(Name = "Zone Border Width", Order = 5, GroupName = "5. Visuals & Colors")]
        public int ZoneLineWidth { get; set; }

        [NinjaScriptProperty]
        [XmlIgnore]
        [Display(Name = "Bullish Border Color", Order = 6, GroupName = "5. Visuals & Colors")]
        public Brush AskBorderColor { get; set; }

        [Browsable(false)]
        public string AskBorderColorSerializable { get => Serialize.BrushToString(AskBorderColor); set => AskBorderColor = Serialize.StringToBrush(value); }

        [NinjaScriptProperty]
        [XmlIgnore]
        [Display(Name = "Bearish Border Color", Order = 7, GroupName = "5. Visuals & Colors")]
        public Brush BidBorderColor { get; set; }

        [Browsable(false)]
        public string BidBorderColorSerializable { get => Serialize.BrushToString(BidBorderColor); set => BidBorderColor = Serialize.StringToBrush(value); }

        [NinjaScriptProperty]
        [Display(Name = "Show Confluence Score Tag [x]", Order = 8, GroupName = "5. Visuals & Colors")]
        public bool ShowScoreLabel { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "Enable Sound Alerts (A / A+)", Order = 9, GroupName = "5. Visuals & Colors")]
        public bool EnableAlerts { get; set; }

        // --- 6. Custom Profile Overrides (6 properties: #41 - #46) ---
        [Range(1, 3)]
        [NinjaScriptProperty]
        [Display(Name = "1. Custom Min CVD Tier (1=B, 2=A, 3=A+)", Order = 1, GroupName = "6. Custom Profile Overrides")]
        public int CustomMinCvdTier { get; set; }

        [Range(30, 1000)]
        [NinjaScriptProperty]
        [Display(Name = "2. Custom Absorption Min CVD Spread", Order = 2, GroupName = "6. Custom Profile Overrides")]
        public int CustomAbsorptionMinCvd { get; set; }

        [Range(1, 50)]
        [NinjaScriptProperty]
        [Display(Name = "3. Custom Max Zone Touches", Order = 3, GroupName = "6. Custom Profile Overrides")]
        public int CustomMaxZoneTouches { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "4. Custom Use EMA20 Bias Guard", Order = 4, GroupName = "6. Custom Profile Overrides")]
        public bool CustomUseEmaBias { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "5. Custom Strict New-Extreme Cooldown", Order = 5, GroupName = "6. Custom Profile Overrides")]
        public bool CustomStrictExtremeCooldown { get; set; }

        [Range(0, 8)]
        [NinjaScriptProperty]
        [Display(Name = "6. Custom CVD Sync Window (Bars)", Order = 6, GroupName = "6. Custom Profile Overrides")]
        public int CustomCvdSyncBars { get; set; }
        #endregion

        protected override void OnStateChange()
        {
            if (State == State.SetDefaults)
            {
                Description               = "All-in-One Order Flow Engine: Deep Effort Zones + Zone-Origin CVD Divergence + Live Pre-Close Evaluator + NQ Footprint Confluence.";
                Name                      = "OrderFlowSniperEngine";
                Calculate                 = Calculate.OnBarClose;
                IsOverlay                 = true;
                DisplayInDataBox          = true;
                DrawOnPricePanel          = true;
                PaintPriceMarkers         = false;
                ScaleJustification        = NinjaTrader.Gui.Chart.ScaleJustification.Right;
                IsSuspendedWhileInactive  = true;
                MaximumBarsLookBack       = MaximumBarsLookBack.Infinite;

                // 1. Strategy Engine defaults
                SignalProfile             = SniperSignalProfile.Balanced;
                EngineMode                = SniperExecutionMode.SniperAtZone;
                RequireEffortZone         = true;
                RequireCvdDivergence      = true;
                EnableZoneOriginCvdDiv    = true;
                ZoneOriginMinCvdSpread    = 100;
                AllowAPlusExtremeOverride = false;
                ExtremeVwapStdDev         = 1.5;
                MinConfluenceScore        = 6;
                MinFadeBarSeconds         = 3;
                SameDirCooldownBars       = 4;

                // 2. Effort Zones defaults
                DirectTouchToleranceTicks = 4;
                FrontRunProximityTicks    = 16;
                MinAgeForFrontRunBars     = 6;
                SweepGraceBars            = 3;
                MaxSweepOvershootTicks    = 48;
                ExtendZonesInfinitely     = true;
                ShowEffortZones           = true;
                ShowEma20                 = true;

                // 3. Footprint defaults
                MinDeltaThreshold         = 90;
                ImbalanceRatio            = 3.0;
                ExhaustionPrintMax        = 5;
                EnableTrap                = true;
                EnableExhaustion          = true;
                EnableBrickWall           = true;
                EnableStacked             = true;

                // 4. Internal CVD defaults
                EnableInternalCvd         = true;
                CvdMinSpread              = 35;
                CvdStrongSpread           = 140;
                CvdMacroLookback          = 95;
                ShowCvdDots               = false;

                // 5. Visuals defaults
                AskColor = Brushes.Lime;
                SolidColorBrush defaultBid = new SolidColorBrush(System.Windows.Media.Color.FromArgb(255, 128, 21, 232));
                defaultBid.Freeze();
                BidColor = defaultBid;

                ZoneOpacity   = 45;
                DrawBorder    = true;
                ZoneLineWidth = 1;

                SolidColorBrush defaultAskBorder = new SolidColorBrush(System.Windows.Media.Color.FromArgb(80, 0, 160, 255));
                defaultAskBorder.Freeze();
                AskBorderColor = defaultAskBorder;

                SolidColorBrush defaultBidBorder = new SolidColorBrush(System.Windows.Media.Color.FromArgb(80, 255, 58, 58));
                defaultBidBorder.Freeze();
                BidBorderColor = defaultBidBorder;

                ShowScoreLabel = true;
                EnableAlerts   = true;

                // 6. Custom Profile defaults
                CustomMinCvdTier            = 2;
                CustomAbsorptionMinCvd      = 140;
                CustomMaxZoneTouches        = 2;
                CustomUseEmaBias            = true;
                CustomStrictExtremeCooldown = true;
                CustomCvdSyncBars           = 2;

                AddPlot(new Stroke(Brushes.White, 2), PlotStyle.Line, "EMA20");
            }
            else if (State == State.DataLoaded)
            {
                ResolveActiveProfile();

                _cvdHigh         = new Series<double>(this, MaximumBarsLookBack.Infinite);
                _cvdLow          = new Series<double>(this, MaximumBarsLookBack.Infinite);
                _cvdClose        = new Series<double>(this, MaximumBarsLookBack.Infinite);

                _rawCvdHigh      = new Series<double>(this, MaximumBarsLookBack.Infinite);
                _rawCvdLow       = new Series<double>(this, MaximumBarsLookBack.Infinite);
                _rawCvdClose     = new Series<double>(this, MaximumBarsLookBack.Infinite);

                _zoneSignal      = new Series<int>(this, MaximumBarsLookBack.Infinite);
                _cvdSignal       = new Series<int>(this, MaximumBarsLookBack.Infinite);
                _masterSignal    = new Series<int>(this, MaximumBarsLookBack.Infinite);
                _confluenceScore = new Series<int>(this, MaximumBarsLookBack.Infinite);

                _swingHighs      = new List<CvdSwingItem>();
                _swingLows       = new List<CvdSwingItem>();

                _atr             = ATR(14);
                _bb              = Bollinger(2, 20);
                _baseRsi         = RSI(9, 1);
                _rsiMomentum     = new Series<double>(this, MaximumBarsLookBack.Infinite);
                _smooth1         = EMA(_rsiMomentum, 3);
                _smooth2         = EMA(_smooth1, 3);
                _signalLine      = EMA(_smooth2, 3);

                _labelFont       = new NinjaTrader.Gui.Tools.SimpleFont("Arial", 9) { Bold = true };
                ResetTrackers();
            }
            else if (State == State.Historical)
            {
                ResolveActiveProfile();

                _zones.Clear();
                _effortZonesChanged = true;
                if (_swingHighs != null) _swingHighs.Clear();
                if (_swingLows != null)  _swingLows.Clear();

                _streak            = 0;
                _collecting        = false;
                _emaSamples        = 0;
                _emaValue          = 0;
                _prevEmaValue      = 0;
                _lastDeltaPositive = false;
                _zoneIsBullish     = false;
                _runHigh           = 0;
                _runLow            = 0;

                _vwapSumPV         = 0;
                _vwapSumV          = 0;
                _vwapSumP2V        = 0;

                ResetTrackers();
            }
        }

        private void ResolveActiveProfile()
        {
            switch (SignalProfile)
            {
                case SniperSignalProfile.SniperStrict:
                    _effMinCvdTier            = 2;
                    _effAbsMinCvd             = 140;
                    _effMaxZoneTouches        = 2;
                    _effUseEmaBias            = true;
                    _effStrictExtremeCooldown = true;
                    _effCvdSyncBars           = 2;
                    break;

                case SniperSignalProfile.Balanced:
                    _effMinCvdTier            = 2;
                    _effAbsMinCvd             = 100;
                    _effMaxZoneTouches        = 3;
                    _effUseEmaBias            = false;
                    _effStrictExtremeCooldown = false;
                    _effCvdSyncBars           = 3;
                    break;

                case SniperSignalProfile.ManualArming:
                    _effMinCvdTier            = 1;
                    _effAbsMinCvd             = 60;
                    _effMaxZoneTouches        = 99;
                    _effUseEmaBias            = false;
                    _effStrictExtremeCooldown = false;
                    _effCvdSyncBars           = 4;
                    break;

                case SniperSignalProfile.Custom:
                default:
                    _effMinCvdTier            = CustomMinCvdTier;
                    _effAbsMinCvd             = CustomAbsorptionMinCvd;
                    _effMaxZoneTouches        = CustomMaxZoneTouches;
                    _effUseEmaBias            = CustomUseEmaBias;
                    _effStrictExtremeCooldown = CustomStrictExtremeCooldown;
                    _effCvdSyncBars           = CustomCvdSyncBars;
                    break;
            }
        }

        private void ResetTrackers()
        {
            _lastBullSigBar  = -100;
            _lastBullSigLow  = double.MaxValue;
            _lastBullSigKey  = string.Empty;

            _lastBearSigBar  = -100;
            _lastBearSigHigh = double.MinValue;
            _lastBearSigKey  = string.Empty;
        }

        protected override void OnBarUpdate()
        {
            _pendingContextBar = -1;
            _captureClosedCvd = false;
            _cvdAuditBar = CurrentBar;
            CvdAuditEvents.Clear();
            _pendingContextEvaluation = null;
            _zoneSignal[0]      = 0;
            _cvdSignal[0]       = 0;
            _masterSignal[0]    = 0;
            _confluenceScore[0] = 0;

            var volType = Bars.BarsSeries.BarsType as NinjaTrader.NinjaScript.BarsTypes.VolumetricBarsType;
            if (volType == null)
            {
                if (!HostedByContextBrain) Draw.TextFixed(this, "SniperVolErr", "OrderFlowSniperEngine Error: Bar Type MUST be 'Volumetric'",
                    TextPosition.TopLeft, Brushes.Red, new NinjaTrader.Gui.Tools.SimpleFont("Arial", 14),
                    Brushes.Transparent, Brushes.Transparent, 0);
                return;
            }

            // 1. Session Reset & Native Session VWAP
            bool isSessionStart = CurrentBar == 0 || Bars.IsFirstBarOfSession;
            if (isSessionStart)
            {
                _swingHighs.Clear();
                _swingLows.Clear();
                _vwapSumPV  = 0;
                _vwapSumV   = 0;
                _vwapSumP2V = 0;
            }

            double typicalPrice = (High[0] + Low[0] + Close[0]) / 3.0;
            double barVol       = Math.Max(1.0, volType.Volumes[CurrentBar].TotalVolume);
            _vwapSumPV  += typicalPrice * barVol;
            _vwapSumV   += barVol;
            _vwapSumP2V += (typicalPrice * typicalPrice) * barVol;

            double vwapVal      = _vwapSumPV / _vwapSumV;
            double vwapVar      = Math.Max(0.0, (_vwapSumP2V / _vwapSumV) - (vwapVal * vwapVal));
            double vwapStd1     = Math.Sqrt(vwapVar);
            double upperBand    = vwapStd1 > TickSize ? (vwapVal + vwapStd1) : _bb.Upper[0];
            double lowerBand    = vwapStd1 > TickSize ? (vwapVal - vwapStd1) : _bb.Lower[0];
            double extremeUpper = vwapStd1 > TickSize ? (vwapVal + (vwapStd1 * ExtremeVwapStdDev)) : _bb.Upper[0];
            double extremeLower = vwapStd1 > TickSize ? (vwapVal - (vwapStd1 * ExtremeVwapStdDev)) : _bb.Lower[0];

            _lastUpperBand    = upperBand;
            _lastLowerBand    = lowerBand;
            _lastExtremeUpper = extremeUpper;
            _lastExtremeLower = extremeLower;

            _rsiMomentum[0] = CurrentBar >= 1 ? (_baseRsi[0] - _baseRsi[1]) : 0.0;

            // 2. Session CVD + Continuous Raw CVD OHLC
            long barDelta = volType.Volumes[CurrentBar].BarDelta;
            long maxDelta = volType.Volumes[CurrentBar].MaxSeenDelta;
            long minDelta = volType.Volumes[CurrentBar].MinSeenDelta;

            double cOpen  = isSessionStart ? 0.0 : _cvdClose[1];
            double cClose = cOpen + barDelta;
            double cHigh  = Math.Max(Math.Max(cOpen, cClose), cOpen + maxDelta);
            double cLow   = Math.Min(Math.Min(cOpen, cClose), cOpen + minDelta);

            _cvdHigh[0]  = cHigh;
            _cvdLow[0]   = cLow;
            _cvdClose[0] = cClose;

            double rOpen  = CurrentBar == 0 ? 0.0 : _rawCvdClose[1];
            double rClose = rOpen + barDelta;
            double rHigh  = Math.Max(Math.Max(rOpen, rClose), rOpen + maxDelta);
            double rLow   = Math.Min(Math.Min(rOpen, rClose), rOpen + minDelta);

            _rawCvdHigh[0]  = rHigh;
            _rawCvdLow[0]   = rLow;
            _rawCvdClose[0] = rClose;

            if (CurrentBar < 1) return;

            // 3. EMA 20 & Deep Effort Zones
            double close       = Close[0];
            double open        = Open[0];
            double high        = High[0];
            double low         = Low[0];
            double barRange    = high - low;
            double upperWick   = high - Math.Max(open, close);
            double lowerWick   = Math.Min(open, close) - low;

            _prevEmaValue = _emaValue;
            if (_emaSamples == 0) _emaValue = close;
            else _emaValue += EmaAlpha * (close - _emaValue);

            _emaSamples++;
            bool emaSlopeUp = _emaValue >= _prevEmaValue;

            if (_emaSamples >= EmaPeriod)
            {
                Value[0] = _emaValue;
                if (!ShowEma20)
                    PlotBrushes[0][0] = Brushes.Transparent;
                else
                    PlotBrushes[0][0] = emaSlopeUp ? Brushes.LimeGreen : Brushes.IndianRed;
            }

            int durationSeconds = Math.Max(1, (int)(Time[0] - Time[1]).TotalSeconds);
            bool deltaPos       = barDelta >= 0;

            if (IsEffortCandle(barDelta, barVol, open, close, TickSize, durationSeconds))
            {
                if (_collecting && deltaPos == _lastDeltaPositive)
                {
                    _streak++;
                    _runHigh = Math.Max(_runHigh, high);
                    _runLow  = Math.Min(_runLow, low);
                }
                else
                {
                    if (_collecting && _streak >= MinStreak) EmitZone(CurrentBar);
                    _collecting        = true;
                    _lastDeltaPositive = deltaPos;
                    _zoneIsBullish     = deltaPos;
                    _streak            = 1;
                    _runHigh           = high;
                    _runLow            = low;
                }
            }
            else
            {
                if (_collecting && _streak >= MinStreak) EmitZone(CurrentBar);
                _collecting = false;
                _streak     = 0;
            }

            double bodyMin      = Math.Min(open, close);
            double bodyMax      = Math.Max(open, close);
            double directTol    = DirectTouchToleranceTicks * TickSize;
            double frontRunTol  = Math.Max(DirectTouchToleranceTicks, FrontRunProximityTicks) * TickSize;
            double sweepMaxDist = MaxSweepOvershootTicks * TickSize;

            int bullZoneScore     = 0;
            int bearZoneScore     = 0;
            _captureClosedCvd = CollectCandidateAudit;
            int bullZoneOriginCvd = 0;
            int bearZoneOriginCvd = 0;

            foreach (EffortZoneItem zone in _zones)
            {
                int zoneAge = CurrentBar - zone.StartBar;

                if (zone.EndBar < 0)
                {
                    bool reachedMaxBars = !ExtendZonesInfinitely && (zoneAge >= MaxZoneBars);
                    bool violated       = zone.IsBullish ? (bodyMin < zone.Bottom) : (bodyMax > zone.Top);

                    if (reachedMaxBars || violated)
                    {
                        zone.EndBar = CurrentBar;
                        _effortZonesChanged = true;

                        if (violated && SweepGraceBars > 0 && zone.TouchCount <= _effMaxZoneTouches)
                        {
                            if (!zone.IsBullish && close < open && high <= zone.Top + sweepMaxDist && close <= zone.Top + frontRunTol)
                            {
                                bearZoneScore = Math.Max(bearZoneScore, 5);
                                if (EnableZoneOriginCvdDiv)
                                    bearZoneOriginCvd = Math.Max(bearZoneOriginCvd, EvaluateZoneOriginBearCvd(zone, rHigh, high, open, close, upperWick, barRange, directTol, zoneAge));
                            }
                            else if (zone.IsBullish && close > open && low >= zone.Bottom - sweepMaxDist && close >= zone.Bottom - frontRunTol)
                            {
                                bullZoneScore = Math.Max(bullZoneScore, 5);
                                if (EnableZoneOriginCvdDiv)
                                    bullZoneOriginCvd = Math.Max(bullZoneOriginCvd, EvaluateZoneOriginBullCvd(zone, rLow, low, open, close, lowerWick, barRange, directTol, zoneAge));
                            }
                        }
                    }
                    else if (zoneAge > 0)
                    {
                        bool allowFrontRun        = zoneAge >= MinAgeForFrontRunBars;
                        double effectiveDirectTol = allowFrontRun ? directTol : 0.0;

                        bool isDirect   = false;
                        bool isFrontRun = false;

                        if (zone.IsBullish)
                        {
                            isDirect   = (low <= zone.Top + effectiveDirectTol && high >= zone.Bottom - effectiveDirectTol);
                            isFrontRun = allowFrontRun && !isDirect && (low <= zone.Top + frontRunTol && low > zone.Top + directTol && low <= Low[1]);
                        }
                        else
                        {
                            isDirect   = (high >= zone.Bottom - effectiveDirectTol && low <= zone.Top + effectiveDirectTol);
                            isFrontRun = allowFrontRun && !isDirect && (high >= zone.Bottom - frontRunTol && high < zone.Bottom - directTol && high >= High[1]);
                        }

                        if (isDirect || isFrontRun)
                        {
                            if (zone.LastTouchBar < 0 || (CurrentBar - zone.LastTouchBar) > 3)
                                zone.TouchCount++;

                            zone.LastTouchBar = CurrentBar;

                            if (zone.TouchCount <= _effMaxZoneTouches)
                            {
                                bool isFresh = zone.TouchCount == 1;
                                int strength = isDirect
                                    ? (isFresh ? 4 : 3)
                                    : (isFresh ? 2 : 1);

                                if (zone.IsBullish)
                                {
                                    bullZoneScore = Math.Max(bullZoneScore, strength);
                                    if (EnableZoneOriginCvdDiv)
                                        bullZoneOriginCvd = Math.Max(bullZoneOriginCvd, EvaluateZoneOriginBullCvd(zone, rLow, low, open, close, lowerWick, barRange, directTol, zoneAge));
                                }
                                else
                                {
                                    bearZoneScore = Math.Max(bearZoneScore, strength);
                                    if (EnableZoneOriginCvdDiv)
                                        bearZoneOriginCvd = Math.Max(bearZoneOriginCvd, EvaluateZoneOriginBearCvd(zone, rHigh, high, open, close, upperWick, barRange, directTol, zoneAge));
                                }
                            }
                        }
                    }
                }
                else if (SweepGraceBars > 0 && zone.TouchCount <= (_effMaxZoneTouches + 1))
                {
                    int barsSinceCut = CurrentBar - zone.EndBar;
                    if (barsSinceCut >= 1 && barsSinceCut <= SweepGraceBars)
                    {
                        if (!zone.IsBullish)
                        {
                            bool validBearSweep = close < open
                                && high > zone.Top
                                && high <= zone.Top + sweepMaxDist
                                && close <= zone.Top + frontRunTol;

                            if (validBearSweep)
                            {
                                bearZoneScore = Math.Max(bearZoneScore, 5);
                                if (EnableZoneOriginCvdDiv)
                                    bearZoneOriginCvd = Math.Max(bearZoneOriginCvd, EvaluateZoneOriginBearCvd(zone, rHigh, high, open, close, upperWick, barRange, directTol, zoneAge));
                            }
                        }
                        else
                        {
                            bool validBullSweep = close > open
                                && low < zone.Bottom
                                && low >= zone.Bottom - sweepMaxDist
                                && close >= zone.Bottom - frontRunTol;

                            if (validBullSweep)
                            {
                                bullZoneScore = Math.Max(bullZoneScore, 5);
                                if (EnableZoneOriginCvdDiv)
                                    bullZoneOriginCvd = Math.Max(bullZoneOriginCvd, EvaluateZoneOriginBullCvd(zone, rLow, low, open, close, lowerWick, barRange, directTol, zoneAge));
                            }
                        }
                    }
                }
            }

            int netZoneSig = 0;
            if (bullZoneScore > 0 && bearZoneScore == 0)      netZoneSig = bullZoneScore;
            else if (bearZoneScore > 0 && bullZoneScore == 0) netZoneSig = -bearZoneScore;
            else if (bullZoneScore > bearZoneScore)           netZoneSig = bullZoneScore;
            else if (bearZoneScore > bullZoneScore)           netZoneSig = -bearZoneScore;
            _zoneSignal[0] = netZoneSig;

            // 4. Internal Swing CVD Divergence Engine
            if (EnableInternalCvd)
            {
                if (CurrentBar >= 5) DetectCvdSwing(2, false);
                if (CurrentBar >= 9) DetectCvdSwing(4, true);

                int minValidBar = CurrentBar - CvdMacroLookback - 10;
                _swingHighs.RemoveAll(s => s.BarIdx < minValidBar);
                _swingLows.RemoveAll(s => s.BarIdx < minValidBar);
            }

            if (CurrentBar < 20) { _captureClosedCvd = false; return; }

            long askAtHigh = volType.Volumes[CurrentBar].GetAskVolumeForPrice(high);
            long bidAtLow  = volType.Volumes[CurrentBar].GetBidVolumeForPrice(low);

            int swingBearCvd = 0;
            int swingBullCvd = 0;

            if (EnableInternalCvd)
            {
                swingBearCvd = EvaluateInternalBearCvd(barDelta, askAtHigh);
                swingBullCvd = EvaluateInternalBullCvd(barDelta, bidAtLow);
            }

            // Combine Swing CVD + Zone-Origin CVD into public _cvdSignal
            _captureClosedCvd = false;
            int totalCurrBullCvd = Math.Max(swingBullCvd, bullZoneOriginCvd);
            int totalCurrBearCvd = Math.Max(swingBearCvd, bearZoneOriginCvd);

            if (totalCurrBullCvd > totalCurrBearCvd)      _cvdSignal[0] = totalCurrBullCvd;
            else if (totalCurrBearCvd > totalCurrBullCvd) _cvdSignal[0] = -totalCurrBearCvd;

            if (ShowCvdDots && Math.Abs(_cvdSignal[0]) >= _effMinCvdTier)
            {
                bool isBullDot = _cvdSignal[0] > 0;
                double dotY = isBullDot ? (low - 6 * TickSize) : (high + 6 * TickSize);
                Draw.Dot(this, $"IntCvdDot_{CurrentBar}", false, 0, dotY, isBullDot ? Brushes.Gold : Brushes.Violet);
            }

            // Profile-driven CVD Sync Window
            int bullLookback = (bullZoneScore == 5) ? (_effCvdSyncBars + 1) : _effCvdSyncBars;
            int bearLookback = (bearZoneScore == 5) ? (_effCvdSyncBars + 1) : _effCvdSyncBars;

            int? syncedBullBar = null, syncedBearBar = null;
            int syncedBullCvd = 0;
            int syncedBearCvd = 0;
            if (EnableInternalCvd || EnableZoneOriginCvdDiv)
            {
                int maxBullLook = Math.Min(bullLookback, CurrentBar);
                for (int b = 0; b <= maxBullLook; b++)
                {
                    int s = _cvdSignal[b];
                    if (s > syncedBullCvd) { syncedBullCvd = s; syncedBullBar = CurrentBar - b; }
                }

                int maxBearLook = Math.Min(bearLookback, CurrentBar);
                for (int b = 0; b <= maxBearLook; b++)
                {
                    int s = _cvdSignal[b];
                    if (-s > syncedBearCvd) { syncedBearCvd = -s; syncedBearBar = CurrentBar - b; }
                }
            }

            bool bullUsedZoneOrigin = (bullZoneOriginCvd > 0 && bullZoneOriginCvd >= swingBullCvd && bullZoneOriginCvd >= syncedBullCvd);
            bool bearUsedZoneOrigin = (bearZoneOriginCvd > 0 && bearZoneOriginCvd >= swingBearCvd && bearZoneOriginCvd >= syncedBearCvd);

            int finalBullCvd = Math.Max(syncedBullCvd, bullZoneOriginCvd);
            int finalBearCvd = Math.Max(syncedBearCvd, bearZoneOriginCvd);

            // 5. Footprint Microstructure
            if (barRange <= 0) return;

            double bodySize     = Math.Abs(close - open);
            double pocPrice     = low;
            long maxVolume      = 0;
            int consecBullDiag  = 0;
            int consecBearDiag  = 0;
            bool hasBullStacked = false;
            bool hasBearStacked = false;

            for (double p = low; p <= high + (TickSize * 0.1); p += TickSize)
            {
                long tickVol = volType.Volumes[CurrentBar].GetTotalVolumeForPrice(p);
                if (tickVol > maxVolume)
                {
                    maxVolume = tickVol;
                    pocPrice  = p;
                }

                if (p > low + (TickSize * 0.1))
                {
                    long askCurr = volType.Volumes[CurrentBar].GetAskVolumeForPrice(p);
                    long bidDiag = volType.Volumes[CurrentBar].GetBidVolumeForPrice(p - TickSize);
                    if (askCurr >= bidDiag * ImbalanceRatio && askCurr >= 10)
                        consecBullDiag++;
                    else
                        consecBullDiag = 0;
                }

                if (p < high - (TickSize * 0.1))
                {
                    long bidCurr = volType.Volumes[CurrentBar].GetBidVolumeForPrice(p);
                    long askDiag = volType.Volumes[CurrentBar].GetAskVolumeForPrice(p + TickSize);
                    if (bidCurr >= askDiag * ImbalanceRatio && bidCurr >= 10)
                        consecBearDiag++;
                    else
                        consecBearDiag = 0;
                }

                if (consecBullDiag >= 3) hasBullStacked = true;
                if (consecBearDiag >= 3) hasBearStacked = true;
            }

            if (HostedByContextBrain)
            {
                _pendingContextBar = CurrentBar;
                _pendingContextEvaluation = Evaluate;
            }
            else Evaluate(ContextZones.None, ContextZones.None, null, null);

            void Evaluate(ContextZones bullContext, ContextZones bearContext, bool? brainBullStack, bool? brainBearStack)
            {
                hasBullStacked = brainBullStack ?? hasBullStacked;
                hasBearStacked = brainBearStack ?? hasBearStacked;
                bool velTurnUp       = _smooth2[0] > _signalLine[0] && _smooth2[0] > _smooth2[1];
                bool velTurnDown     = _smooth2[0] < _signalLine[0] && _smooth2[0] < _smooth2[1];
                bool isDojiRange     = bodySize <= (barRange * 0.35);
                bool speedAllowsFade = (MinFadeBarSeconds <= 0) || (durationSeconds >= MinFadeBarSeconds);

                bool bullRejection   = (close > open) || (lowerWick >= barRange * 0.30);
                bool bearRejection   = (close < open) || (upperWick >= barRange * 0.30);

                bool bearTrap = EnableTrap
                    && pocPrice >= high - (barRange * 0.25)
                    && barDelta >= MinDeltaThreshold
                    && bearRejection;

                bool bearBrickWall = EnableBrickWall
                    && isDojiRange
                    && upperWick >= (barRange * 0.50)
                    && barDelta >= MinDeltaThreshold;

                bool bearExhaust = EnableExhaustion
                    && askAtHigh <= ExhaustionPrintMax
                    && close < high
                    && (bearRejection || hasBearStacked);

                bool bearStackRev = EnableStacked
                    && hasBearStacked
                    && close < open
                    && (netZoneSig < 0 || bearContext != ContextZones.None || high >= upperBand);

                bool bullTrap = EnableTrap
                    && pocPrice <= low + (barRange * 0.25)
                    && barDelta <= -MinDeltaThreshold
                    && bullRejection;

                bool bullBrickWall = EnableBrickWall
                    && isDojiRange
                    && lowerWick >= (barRange * 0.50)
                    && barDelta <= -MinDeltaThreshold;

                bool bullExhaust = EnableExhaustion
                    && bidAtLow <= ExhaustionPrintMax
                    && close > low
                    && (bullRejection || hasBullStacked);

                bool bullStackRev = EnableStacked
                    && hasBullStacked
                    && close > open
                    && (netZoneSig > 0 || bullContext != ContextZones.None || low <= lowerBand);

                // 6. Confluence Evaluation
                EvaluateConfluenceSide(
                    isBull: true,
                    zoneSig: bullZoneScore, context: bullContext,
                    cvdSig: finalBullCvd,
                    currBarCvdSig: swingBullCvd,
                    usedZoneOriginCvd: bullUsedZoneOrigin,
                    withEmaTrend: emaSlopeUp,
                    atBandExtreme: low <= lowerBand,
                    atVwapExtremeOverride: low <= extremeLower,
                    velTurn: velTurnUp,
                    speedAllowsFade: speedAllowsFade,
                    barConfirmsDirection: bullRejection,
                    strictDirectionalClose: close > open,
                    hasBrickWall: bullBrickWall,
                    hasTrap: bullTrap,
                    hasExhaust: bullExhaust,
                    hasStack: bullStackRev);

                EvaluateConfluenceSide(
                    isBull: false,
                    zoneSig: bearZoneScore, context: bearContext,
                    cvdSig: finalBearCvd,
                    currBarCvdSig: swingBearCvd,
                    usedZoneOriginCvd: bearUsedZoneOrigin,
                    withEmaTrend: !emaSlopeUp,
                    atBandExtreme: high >= upperBand,
                    atVwapExtremeOverride: high >= extremeUpper,
                    velTurn: velTurnDown,
                    speedAllowsFade: speedAllowsFade,
                    barConfirmsDirection: bearRejection,
                    strictDirectionalClose: close < open,
                    hasBrickWall: bearBrickWall,
                    hasTrap: bearTrap,
                    hasExhaust: bearExhaust,
                    hasStack: bearStackRev);
                if (BullAudit != null && finalBullCvd > 0)
                {
                    BullAudit.CvdDetectionBar = bullUsedZoneOrigin ? CurrentBar : syncedBullBar;
                    BullAudit.CvdSource = bullUsedZoneOrigin ? "Zone origin" : "Signed CVD";
                }
                if (BearAudit != null && finalBearCvd > 0)
                {
                    BearAudit.CvdDetectionBar = bearUsedZoneOrigin ? CurrentBar : syncedBearBar;
                    BearAudit.CvdSource = bearUsedZoneOrigin ? "Zone origin" : "Signed CVD";
                }
            }
        }

        #region Live Forming-Bar Read-Only Evaluator (For Pre-Close Stop Trigger in Strategy)
        /// <summary>
        /// Evaluates a projected closing 40-Range bar tick-by-tick WITHOUT mutating historical indicator state.
        /// Returns Tier (+1..+3 Long, -1..-3 Short, 0 None).
        /// </summary>
        public int EvaluateFormingBarSignal(
            bool checkLong,
            double open, double high, double low, double close,
            long barDelta, long maxDelta, long minDelta,
            long askAtHigh, long bidAtLow, double pocPrice,
            bool hasBullStacked, bool hasBearStacked,
            int durationSeconds,
            out int scoreOut, out bool hasCvdOut)
        {
            scoreOut  = 0;
            hasCvdOut = false;

            if (CurrentBar < 20 || _zones == null || _rawCvdClose == null || _cvdClose == null)
                return 0;

            double barRange = high - low;
            if (barRange <= 0) return 0;

            int nextBarIdx      = CurrentBar + 1;
            double bodyMin      = Math.Min(open, close);
            double bodyMax      = Math.Max(open, close);
            double upperWick    = high - bodyMax;
            double lowerWick    = bodyMin - low;
            double bodySize     = Math.Abs(close - open);

            double directTol    = DirectTouchToleranceTicks * TickSize;
            double frontRunTol  = Math.Max(DirectTouchToleranceTicks, FrontRunProximityTicks) * TickSize;
            double sweepMaxDist = MaxSweepOvershootTicks * TickSize;

            double rOpen        = _rawCvdClose[0];
            double rClose       = rOpen + barDelta;
            double rHigh        = Math.Max(Math.Max(rOpen, rClose), rOpen + maxDelta);
            double rLow         = Math.Min(Math.Min(rOpen, rClose), rOpen + minDelta);

            double cOpen        = _cvdClose[0];
            double cClose       = cOpen + barDelta;
            double cHigh        = Math.Max(Math.Max(cOpen, cClose), cOpen + maxDelta);
            double cLow         = Math.Min(Math.Min(cOpen, cClose), cOpen + minDelta);

            int zoneScore       = 0;
            int zoneOriginCvd   = 0;

            // Read-only scan of active & recently-cut zones
            foreach (EffortZoneItem zone in _zones)
            {
                if (zone.IsBullish != checkLong) continue;
                int zoneAge = nextBarIdx - zone.StartBar;

                if (zone.EndBar < 0)
                {
                    bool violated = checkLong ? (bodyMin < zone.Bottom) : (bodyMax > zone.Top);
                    if (violated)
                    {
                        if (SweepGraceBars > 0 && zone.TouchCount <= _effMaxZoneTouches)
                        {
                            if (!checkLong && close < open && high <= zone.Top + sweepMaxDist && close <= zone.Top + frontRunTol)
                            {
                                zoneScore = Math.Max(zoneScore, 5);
                                if (EnableZoneOriginCvdDiv)
                                    zoneOriginCvd = Math.Max(zoneOriginCvd, EvaluateZoneOriginBearCvd(zone, rHigh, high, open, close, upperWick, barRange, directTol, zoneAge));
                            }
                            else if (checkLong && close > open && low >= zone.Bottom - sweepMaxDist && close >= zone.Bottom - frontRunTol)
                            {
                                zoneScore = Math.Max(zoneScore, 5);
                                if (EnableZoneOriginCvdDiv)
                                    zoneOriginCvd = Math.Max(zoneOriginCvd, EvaluateZoneOriginBullCvd(zone, rLow, low, open, close, lowerWick, barRange, directTol, zoneAge));
                            }
                        }
                    }
                    else if (zoneAge > 0)
                    {
                        bool allowFrontRun        = zoneAge >= MinAgeForFrontRunBars;
                        double effectiveDirectTol = allowFrontRun ? directTol : 0.0;

                        bool isDirect = checkLong
                            ? (low <= zone.Top + effectiveDirectTol && high >= zone.Bottom - effectiveDirectTol)
                            : (high >= zone.Bottom - effectiveDirectTol && low <= zone.Top + effectiveDirectTol);

                        bool isFrontRun = allowFrontRun && !isDirect && (checkLong
                            ? (low <= zone.Top + frontRunTol && low > zone.Top + directTol && low <= Low[0])
                            : (high >= zone.Bottom - frontRunTol && high < zone.Bottom - directTol && high >= High[0]));

                        if (isDirect || isFrontRun)
                        {
                            int projTouches = (zone.LastTouchBar < 0 || (nextBarIdx - zone.LastTouchBar) > 3)
                                ? zone.TouchCount + 1 : zone.TouchCount;

                            if (projTouches <= _effMaxZoneTouches)
                            {
                                bool isFresh = projTouches == 1;
                                int strength = isDirect ? (isFresh ? 4 : 3) : (isFresh ? 2 : 1);
                                zoneScore = Math.Max(zoneScore, strength);

                                if (EnableZoneOriginCvdDiv)
                                {
                                    int zCvd = checkLong
                                        ? EvaluateZoneOriginBullCvd(zone, rLow, low, open, close, lowerWick, barRange, directTol, zoneAge)
                                        : EvaluateZoneOriginBearCvd(zone, rHigh, high, open, close, upperWick, barRange, directTol, zoneAge);
                                    zoneOriginCvd = Math.Max(zoneOriginCvd, zCvd);
                                }
                            }
                        }
                    }
                }
                else if (SweepGraceBars > 0 && zone.TouchCount <= (_effMaxZoneTouches + 1))
                {
                    int barsSinceCut = nextBarIdx - zone.EndBar;
                    if (barsSinceCut >= 1 && barsSinceCut <= SweepGraceBars)
                    {
                        bool validSweep = checkLong
                            ? (close > open && low < zone.Bottom && low >= zone.Bottom - sweepMaxDist && close >= zone.Bottom - frontRunTol)
                            : (close < open && high > zone.Top && high <= zone.Top + sweepMaxDist && close <= zone.Top + frontRunTol);

                        if (validSweep)
                        {
                            zoneScore = Math.Max(zoneScore, 5);
                            if (EnableZoneOriginCvdDiv)
                            {
                                int zCvd = checkLong
                                    ? EvaluateZoneOriginBullCvd(zone, rLow, low, open, close, lowerWick, barRange, directTol, zoneAge)
                                    : EvaluateZoneOriginBearCvd(zone, rHigh, high, open, close, upperWick, barRange, directTol, zoneAge);
                                zoneOriginCvd = Math.Max(zoneOriginCvd, zCvd);
                            }
                        }
                    }
                }
            }

            // Projected Swing CVD Divergence + recent synced CVD
            int syncedCvd = 0;
            int lookBack = (zoneScore == 5) ? _effCvdSyncBars : Math.Max(0, _effCvdSyncBars - 1);
            for (int b = 0; b <= Math.Min(lookBack, CurrentBar); b++)
            {
                int s = _cvdSignal[b];
                if (checkLong && s > 0)  syncedCvd = Math.Max(syncedCvd, s);
                if (!checkLong && s < 0) syncedCvd = Math.Max(syncedCvd, Math.Abs(s));
            }

            int liveSwingCvd = EnableInternalCvd
                ? (checkLong
                    ? EvaluateFormingSwingBullCvd(low, cLow, open, close, barDelta, bidAtLow)
                    : EvaluateFormingSwingBearCvd(high, cHigh, open, close, barDelta, askAtHigh))
                : 0;

            int finalCvd = Math.Max(Math.Max(syncedCvd, liveSwingCvd), zoneOriginCvd);
            hasCvdOut    = finalCvd >= _effMinCvdTier;

            if (RequireCvdDivergence && finalCvd < _effMinCvdTier)
                return 0;

            // Footprint micro-patterns on forming bar
            bool isDojiRange     = bodySize <= (barRange * 0.35);
            bool speedAllowsFade = (MinFadeBarSeconds <= 0) || (durationSeconds >= MinFadeBarSeconds);
            bool rejection       = checkLong ? (close > open || lowerWick >= barRange * 0.30) : (close < open || upperWick >= barRange * 0.30);
            bool strictClose     = checkLong ? (close > open) : (close < open);
            bool atBandExtreme   = checkLong ? (low <= _lastLowerBand) : (high >= _lastUpperBand);
            bool atVwapExtreme   = checkLong ? (low <= _lastExtremeLower) : (high >= _lastExtremeUpper);

            bool hasTrap = EnableTrap && rejection && (checkLong
                ? (pocPrice <= low + (barRange * 0.25) && barDelta <= -MinDeltaThreshold)
                : (pocPrice >= high - (barRange * 0.25) && barDelta >= MinDeltaThreshold));

            bool hasBrickWall = EnableBrickWall && isDojiRange && (checkLong
                ? (lowerWick >= barRange * 0.50 && barDelta <= -MinDeltaThreshold)
                : (upperWick >= barRange * 0.50 && barDelta >= MinDeltaThreshold));

            bool hasExhaust = EnableExhaustion && (checkLong
                ? (bidAtLow <= ExhaustionPrintMax && close > low && (rejection || hasBullStacked))
                : (askAtHigh <= ExhaustionPrintMax && close < high && (rejection || hasBearStacked)));

            bool hasStack = EnableStacked && (checkLong
                ? (hasBullStacked && close > open && (zoneScore > 0 || low <= _lastLowerBand))
                : (hasBearStacked && close < open && (zoneScore > 0 || high >= _lastUpperBand)));

            bool hasCorePattern = hasBrickWall || hasTrap || hasExhaust;
            bool hasAnyPattern  = hasCorePattern || hasStack;

            bool isExtremeOverride = AllowAPlusExtremeOverride
                && zoneScore == 0
                && liveSwingCvd >= 3
                && hasCorePattern
                && strictClose
                && atVwapExtreme;

            if (!hasAnyPattern && !(zoneScore > 0 && finalCvd >= 2 && rejection))
                return 0;

            if (RequireEffortZone && zoneScore == 0 && !isExtremeOverride)
                return 0;

            if (!speedAllowsFade && !hasBrickWall)
                return 0;

            double projEma = _emaValue + EmaAlpha * (close - _emaValue);
            bool withEma   = checkLong ? (projEma >= _emaValue) : (projEma <= _emaValue);

            if (_effUseEmaBias && !withEma && !isExtremeOverride)
            {
                bool isFreshOrSweep = (zoneScore == 5 || zoneScore == 4 || zoneScore == 2);
                if (!isFreshOrSweep && finalCvd < 3)
                    return 0;
            }

            // Cooldown check
            string patternName = hasBrickWall ? "WALL" : (hasTrap ? "TRAP" : (hasExhaust ? "EXHAUST" : (hasStack ? "STACK" : (zoneScore == 5 ? "SWEEP" : "ZONE+CVD"))));
            bool isSweep       = (zoneScore == 5);
            string sigKey      = isExtremeOverride ? $"{patternName}_EXT" : (isSweep && patternName != "SWEEP" ? $"{patternName}_SWP" : patternName);

            if (SameDirCooldownBars > 0)
            {
                if (checkLong && (nextBarIdx - _lastBullSigBar) <= SameDirCooldownBars)
                {
                    if (_effStrictExtremeCooldown && low >= _lastBullSigLow) return 0;
                    if (!_effStrictExtremeCooldown && sigKey == _lastBullSigKey) return 0;
                }
                else if (!checkLong && (nextBarIdx - _lastBearSigBar) <= SameDirCooldownBars)
                {
                    if (_effStrictExtremeCooldown && high <= _lastBearSigHigh) return 0;
                    if (!_effStrictExtremeCooldown && sigKey == _lastBearSigKey) return 0;
                }
            }

            // Score calculation (identical to EvaluateConfluenceSide)
            int score = 0;
            if (zoneScore == 5 || zoneScore == 4)      score += 3;
            else if (zoneScore == 3 || zoneScore == 2) score += 2;
            else if (zoneScore == 1)                   score += 1;
            else if (isExtremeOverride)                score += 2;

            if (finalCvd >= 3)                         score += 3;
            else if (finalCvd == 2)                    score += 2;
            else if (finalCvd == 1)                    score += 1;

            if (hasBrickWall || hasTrap)               score += 3;
            else if (hasExhaust || hasStack)           score += 2;

            int patternCount = (hasBrickWall ? 1 : 0) + (hasTrap ? 1 : 0) + (hasExhaust ? 1 : 0) + (hasStack ? 1 : 0);
            if (patternCount >= 2)                     score += 1;

            if (withEma)                               score += 1;
            if (atBandExtreme)                         score += 1;

            score = Math.Min(10, score);
            if (score < MinConfluenceScore)
                return 0;

            int tier  = (score >= 8 && finalCvd >= 2) ? 3 : (score >= 6 ? 2 : 1);
            scoreOut  = checkLong ? score : -score;
            return checkLong ? tier : -tier;
        }

        private int EvaluateFormingSwingBearCvd(double high, double cvdHighVal, double open, double close, long barDelta, long askAtHigh)
        {
            if (high < MAX(High, 2)[0]) return 0;

            double absTol   = 6 * TickSize;
            double maxStall = 32 * TickSize;
            bool hasExh     = askAtHigh <= ExhaustionPrintMax;
            int nextBarIdx  = CurrentBar + 1;

            for (int i = _swingHighs.Count - 1; i >= 0; i--)
            {
                var sw = _swingHighs[i];
                int dist = nextBarIdx - sw.BarIdx;
                if (dist < 3 || dist > CvdMacroLookback) continue;

                double pDiff = high - sw.Price;
                double cDiff = cvdHighVal - sw.Cvd;

                int type = 0;
                if (pDiff >= 0 && cDiff <= -CvdMinSpread) type = 1;
                else if (hasExh && pDiff >= 18 * TickSize && cDiff <= -15) type = 3;
                else if (pDiff <= absTol && pDiff >= -maxStall && cDiff >= _effAbsMinCvd) type = 2;

                if (type == 0) continue;

                double spread = Math.Abs(cDiff);
                int pts = 1;
                if (dist >= 8 || type == 3) pts++;
                if (high >= _bb.Upper[0] || hasExh || close < open || barDelta < 0) pts++;
                if (spread >= CvdStrongSpread || (type != 2 && pDiff >= 16 * TickSize)) pts++;

                return pts >= 4 ? 3 : (pts == 3 ? 2 : 1);
            }
            return 0;
        }

        private int EvaluateFormingSwingBullCvd(double low, double cvdLowVal, double open, double close, long barDelta, long bidAtLow)
        {
            if (low > MIN(Low, 2)[0]) return 0;

            double absTol   = 6 * TickSize;
            double maxStall = 32 * TickSize;
            bool hasExh     = bidAtLow <= ExhaustionPrintMax;
            int nextBarIdx  = CurrentBar + 1;

            for (int i = _swingLows.Count - 1; i >= 0; i--)
            {
                var sw = _swingLows[i];
                int dist = nextBarIdx - sw.BarIdx;
                if (dist < 3 || dist > CvdMacroLookback) continue;

                double pDiff = low - sw.Price;
                double cDiff = cvdLowVal - sw.Cvd;

                int type = 0;
                if (pDiff <= 0 && cDiff >= CvdMinSpread) type = 1;
                else if (hasExh && pDiff <= -18 * TickSize && cDiff >= 15) type = 3;
                else if (pDiff >= -absTol && pDiff <= maxStall && cDiff <= -_effAbsMinCvd) type = 2;

                if (type == 0) continue;

                double spread = Math.Abs(cDiff);
                int pts = 1;
                if (dist >= 8 || type == 3) pts++;
                if (low <= _bb.Lower[0] || hasExh || close > open || barDelta > 0) pts++;
                if (spread >= CvdStrongSpread || (type != 2 && (sw.Price - low) >= 16 * TickSize)) pts++;

                return pts >= 4 ? 3 : (pts == 3 ? 2 : 1);
            }
            return 0;
        }
        #endregion

        #region Zone & Zone-Origin CVD Helper Methods
        private int EvaluateZoneOriginBearCvd(
            EffortZoneItem zone, double currRawCvdHigh,
            double high, double open, double close, double upperWick, double barRange,
            double directTol, int zoneAge)
        {
			if (zoneAge < 50) return 0; // Distant zones only (>= 50 bars old)
            double cDiff = currRawCvdHigh - zone.OriginRawCvdHigh;

            // 1. Classic Zone-Origin Bearish Div: Price returned to the Bearish Zone while CVD is LOWER than at zone creation (works at ANY bar distance)
            if (cDiff <= -ZoneOriginMinCvdSpread)
                return RecordCvd(Math.Abs(cDiff) >= CvdStrongSpread * 1.5 ? 3 : 2, false, "Zone origin classic", zone.StartBar, zone.Top, high, zone.OriginRawCvdHigh, currRawCvdHigh);

            // 2. Absorption Zone-Origin Bearish Div: Massive buying absorbed below zone ceiling without breaking out (capped at 120 bars age to avoid runaway-trend traps)
            bool strongReject = (close < open) || (barRange > 0 && upperWick >= barRange * 0.40);
            int absReq        = Math.Max(ZoneOriginMinCvdSpread, _effAbsMinCvd);
            if (zoneAge <= 120 && strongReject && high <= zone.Top + directTol && cDiff >= absReq)
                return RecordCvd(Math.Abs(cDiff) >= CvdStrongSpread * 2.0 ? 3 : 2, false, "Zone origin absorption", zone.StartBar, zone.Top, high, zone.OriginRawCvdHigh, currRawCvdHigh);

            return 0;
        }

        private int EvaluateZoneOriginBullCvd(
            EffortZoneItem zone, double currRawCvdLow,
            double low, double open, double close, double lowerWick, double barRange,
            double directTol, int zoneAge)
        {
			if (zoneAge < 50) return 0; // Distant zones only (>= 50 bars old)
            double cDiff = currRawCvdLow - zone.OriginRawCvdLow;

            // 1. Classic Zone-Origin Bullish Div: Price returned to the Bullish Zone while CVD is HIGHER than at zone creation (works at ANY bar distance)
            if (cDiff >= ZoneOriginMinCvdSpread)
                return RecordCvd(Math.Abs(cDiff) >= CvdStrongSpread * 1.5 ? 3 : 2, true, "Zone origin classic", zone.StartBar, zone.Bottom, low, zone.OriginRawCvdLow, currRawCvdLow);

            // 2. Absorption Zone-Origin Bullish Div: Massive selling absorbed above zone floor without breaking down
            bool strongReject = (close > open) || (barRange > 0 && lowerWick >= barRange * 0.40);
            int absReq        = Math.Max(ZoneOriginMinCvdSpread, _effAbsMinCvd);
            if (zoneAge <= 120 && strongReject && low >= zone.Bottom - directTol && cDiff <= -absReq)
                return RecordCvd(Math.Abs(cDiff) >= CvdStrongSpread * 2.0 ? 3 : 2, true, "Zone origin absorption", zone.StartBar, zone.Bottom, low, zone.OriginRawCvdLow, currRawCvdLow);

            return 0;
        }

        private bool IsEffortCandle(double delta, double volume, double open, double close, double tickSize, int durationSeconds)
        {
            if (volume <= 0 || tickSize <= 0) return false;

            double effortPct = (Math.Abs(delta) / volume) * 100.0;
            if (effortPct < MinEffortPct || effortPct > MaxEffortPct) return false;

            double bodyTicks = Math.Round(Math.Abs(close - open) / tickSize, MidpointRounding.AwayFromZero);
            if (Math.Abs(delta / (bodyTicks + 1.0)) > MaxDeltaPerBodyTick) return false;

            if (delta >= 0 ? close < open : close >= open) return false;

            return durationSeconds <= MaxCandleSeconds;
        }

        private void EmitZone(int currentBarIdx)
        {
            int barsAgo        = Math.Min(_streak, CurrentBar);
            double startLow    = Low[barsAgo];
            double startHigh   = High[barsAgo];
            double bottomRange = Math.Min(_runLow, startLow);
            double topRange    = Math.Max(_runHigh, startHigh);

            // Capture continuous CVD extremes across the exact effort candles that created this zone
            double originCvdHigh = double.MinValue;
            double originCvdLow  = double.MaxValue;
            for (int b = 1; b <= barsAgo; b++)
            {
                if (_rawCvdHigh[b] > originCvdHigh) originCvdHigh = _rawCvdHigh[b];
                if (_rawCvdLow[b] < originCvdLow)   originCvdLow  = _rawCvdLow[b];
            }
            if (originCvdHigh == double.MinValue) originCvdHigh = _rawCvdHigh[0];
            if (originCvdLow == double.MaxValue)  originCvdLow  = _rawCvdLow[0];

            double bottom, top;
            if (_zoneIsBullish)
            {
                bottom = bottomRange;
                top    = bottomRange + (topRange - bottomRange) * 0.5;
            }
            else
            {
                bottom = topRange - (topRange - bottomRange) * 0.5;
                top    = topRange;
            }

            _effortZonesChanged = true;
            _zones.Add(new EffortZoneItem(currentBarIdx, bottom, top, _zoneIsBullish, originCvdHigh, originCvdLow));
        }
        #endregion

        #region Internal Swing CVD Divergence Methods
        private void DetectCvdSwing(int strength, bool isMacro)
        {
            int pivotBarIdx  = CurrentBar - strength;
            double pivotHigh = High[strength];
            double pivotLow  = Low[strength];

            bool isSwingHigh = true;
            bool isSwingLow  = true;

            for (int i = 0; i <= strength * 2; i++)
            {
                if (i == strength) continue;
                if (High[i] > pivotHigh) isSwingHigh = false;
                if (Low[i] < pivotLow)   isSwingLow  = false;
                if (!isSwingHigh && !isSwingLow) break;
            }

            if (isSwingHigh)
                AddOrUpgradeCvdSwing(_swingHighs, pivotBarIdx, pivotHigh, _cvdHigh[strength], isMacro);

            if (isSwingLow)
                AddOrUpgradeCvdSwing(_swingLows, pivotBarIdx, pivotLow, _cvdLow[strength], isMacro);
        }

        private void AddOrUpgradeCvdSwing(List<CvdSwingItem> list, int barIdx, double price, double cvd, bool isMacro)
        {
            var existing = list.FirstOrDefault(s => s.BarIdx == barIdx);
            if (existing != null)
            {
                if (isMacro) existing.IsMacro = true;
                return;
            }
            list.Add(new CvdSwingItem { BarIdx = barIdx, Price = price, Cvd = cvd, IsMacro = isMacro });
        }

        private int EvaluateInternalBearCvd(long barDelta, long askAtHigh)
        {
            if (High[0] < MAX(High, 3)[0]) return 0;

            double absTol   = 6 * TickSize;
            double maxStall = 32 * TickSize;
            bool hasExh     = askAtHigh <= ExhaustionPrintMax;

            CvdSwingItem bestNearby = null;
            int nearbyType = 0;
            CvdSwingItem bestMacro = null;
            int macroType = 0;

            for (int i = _swingHighs.Count - 1; i >= 0; i--)
            {
                var sw = _swingHighs[i];
                int dist = CurrentBar - sw.BarIdx;
                if (dist < 3 || dist > CvdMacroLookback) continue;

                double pDiff = High[0] - sw.Price;
                double cDiff = _cvdHigh[0] - sw.Cvd;

                int type = 0;
                if (pDiff >= 0 && cDiff <= -CvdMinSpread) type = 1;
                else if (hasExh && pDiff >= 18 * TickSize && cDiff <= -15) type = 3;
                else if (pDiff <= absTol && pDiff >= -maxStall && cDiff >= _effAbsMinCvd) type = 2;

                if (type == 0) continue;

                double lineTol = type == 2 ? absTol : 0.0;
                double maxBetween = double.MinValue;
                for (int b = 1; b < dist; b++)
                    if (High[b] > maxBetween) maxBetween = High[b];

                bool cleanSight = maxBetween <= Math.Max(sw.Price, High[0]) + lineTol;
                bool validSweep = dist >= 15 && High[0] >= sw.Price
                    && Math.Abs(cDiff) >= CvdStrongSpread * 1.5
                    && maxBetween <= Math.Max(sw.Price, High[0]) + (20 * TickSize)
                    && (hasExh || Close[0] < Open[0]);

                if (!cleanSight && !validSweep) continue;

                if (dist <= 38 && bestNearby == null)
                {
                    bestNearby = sw;
                    nearbyType = type;
                }
                else if (dist > 38 && (sw.IsMacro || cleanSight || validSweep) && bestMacro == null)
                {
                    bestMacro = sw;
                    macroType = type;
                }

                if (bestNearby != null && bestMacro != null) break;
            }

            if (bestNearby == null && bestMacro == null) return 0;

            var primary   = bestNearby ?? bestMacro;
            int pType     = bestNearby != null ? nearbyType : macroType;
            bool isDual   = bestNearby != null && bestMacro != null;
            int distPri   = CurrentBar - primary.BarIdx;
            double spread = Math.Abs(_cvdHigh[0] - primary.Cvd);
            double pMove  = High[0] - primary.Price;

            int pts = 1;
            if (distPri >= 8 || isDual || pType == 3) pts++;
            if (High[0] >= _bb.Upper[0] || hasExh || Close[0] < Open[0] || barDelta < 0) pts++;
            if (spread >= CvdStrongSpread || isDual || (pType != 2 && pMove >= 16 * TickSize)) pts++;

            return RecordCvd(pts >= 4 ? 3 : (pts == 3 ? 2 : 1), false,
                isDual ? "Swing nearby + macro" : bestNearby != null ? "Swing nearby" : "Swing macro",
                primary.BarIdx, primary.Price, High[0], primary.Cvd, _cvdHigh[0]);
        }

        private int EvaluateInternalBullCvd(long barDelta, long bidAtLow)
        {
            if (Low[0] > MIN(Low, 3)[0]) return 0;

            double absTol   = 6 * TickSize;
            double maxStall = 32 * TickSize;
            bool hasExh     = bidAtLow <= ExhaustionPrintMax;

            CvdSwingItem bestNearby = null;
            int nearbyType = 0;
            CvdSwingItem bestMacro = null;
            int macroType = 0;

            for (int i = _swingLows.Count - 1; i >= 0; i--)
            {
                var sw = _swingLows[i];
                int dist = CurrentBar - sw.BarIdx;
                if (dist < 3 || dist > CvdMacroLookback) continue;

                double pDiff = Low[0] - sw.Price;
                double cDiff = _cvdLow[0] - sw.Cvd;

                int type = 0;
                if (pDiff <= 0 && cDiff >= CvdMinSpread) type = 1;
                else if (hasExh && pDiff <= -18 * TickSize && cDiff >= 15) type = 3;
                else if (pDiff >= -absTol && pDiff <= maxStall && cDiff <= -_effAbsMinCvd) type = 2;

                if (type == 0) continue;

                double lineTol = type == 2 ? absTol : 0.0;
                double minBetween = double.MaxValue;
                for (int b = 1; b < dist; b++)
                    if (Low[b] < minBetween) minBetween = Low[b];

                bool cleanSight = minBetween >= Math.Min(sw.Price, Low[0]) - lineTol;
                bool validSweep = dist >= 15 && Low[0] <= sw.Price
                    && Math.Abs(cDiff) >= CvdStrongSpread * 1.5
                    && minBetween >= Math.Min(sw.Price, Low[0]) - (20 * TickSize)
                    && (hasExh || Close[0] > Open[0]);

                if (!cleanSight && !validSweep) continue;

                if (dist <= 38 && bestNearby == null)
                {
                    bestNearby = sw;
                    nearbyType = type;
                }
                else if (dist > 38 && (sw.IsMacro || cleanSight || validSweep) && bestMacro == null)
                {
                    bestMacro = sw;
                    macroType = type;
                }

                if (bestNearby != null && bestMacro != null) break;
            }

            if (bestNearby == null && bestMacro == null) return 0;

            var primary   = bestNearby ?? bestMacro;
            int pType     = bestNearby != null ? nearbyType : macroType;
            bool isDual   = bestNearby != null && bestMacro != null;
            int distPri   = CurrentBar - primary.BarIdx;
            double spread = Math.Abs(_cvdLow[0] - primary.Cvd);
            double pMove  = primary.Price - Low[0];

            int pts = 1;
            if (distPri >= 8 || isDual || pType == 3) pts++;
            if (Low[0] <= _bb.Lower[0] || hasExh || Close[0] > Open[0] || barDelta > 0) pts++;
            if (spread >= CvdStrongSpread || isDual || (pType != 2 && pMove >= 16 * TickSize)) pts++;

            return RecordCvd(pts >= 4 ? 3 : (pts == 3 ? 2 : 1), true,
                isDual ? "Swing nearby + macro" : bestNearby != null ? "Swing nearby" : "Swing macro",
                primary.BarIdx, primary.Price, Low[0], primary.Cvd, _cvdLow[0]);
        }
        #endregion

        #region Confluence Scoring & Drawing
        private void EvaluateConfluenceSide(
            bool isBull, int zoneSig, ContextZones context, int cvdSig, int currBarCvdSig, bool usedZoneOriginCvd, bool withEmaTrend,
            bool atBandExtreme, bool atVwapExtremeOverride,
            bool velTurn, bool speedAllowsFade, bool barConfirmsDirection, bool strictDirectionalClose,
            bool hasBrickWall, bool hasTrap, bool hasExhaust, bool hasStack)
        {
            const ContextZones directionalZones = ContextZones.Absorption | ContextZones.Imbalance | ContextZones.Retest50;
            const ContextZones referenceLevels = ContextZones.Hvn | ContextZones.Vwap | ContextZones.VwapBand
                | ContextZones.AnchoredVwap | ContextZones.ProfilePoc | ContextZones.ProfileVah | ContextZones.ProfileVal | ContextZones.DeltaProfile | ContextZones.TapeProgress;
            bool effort = zoneSig > 0;
            if (!effort && context != ContextZones.None)
                zoneSig = (context & directionalZones) != 0 ? 3 : 1;

            bool hasCoreFpPattern = hasBrickWall || hasTrap || hasExhaust;
            bool hasAnyPattern    = hasCoreFpPattern || hasStack;

            bool isExtremeOverride = AllowAPlusExtremeOverride
                && zoneSig == 0
                && currBarCvdSig >= 3
                && hasCoreFpPattern
                && strictDirectionalClose
                && atVwapExtremeOverride;

            int score = 0;

            if (zoneSig == 5 || zoneSig == 4)      score += 3;
            else if (zoneSig == 3 || zoneSig == 2) score += 2;
            else if (zoneSig == 1)                 score += 1;
            else if (isExtremeOverride)            score += 2;

            int zonePoints = score;
            if (cvdSig >= 3)                       score += 3;
            else if (cvdSig == 2)                  score += 2;
            else if (cvdSig == 1)                  score += 1;

            int cvdPoints = score - zonePoints;
            string patternName;
            if (hasBrickWall)
            {
                score += 3;
                patternName = "WALL";
            }
            else if (hasTrap)
            {
                score += 3;
                patternName = "TRAP";
            }
            else if (hasExhaust)
            {
                score += 2;
                patternName = "EXHAUST";
            }
            else if (hasStack)
            {
                score += 2;
                patternName = "STACK";
            }
            else
            {
                patternName = zoneSig == 5 ? "SWEEP" : "ZONE+CVD";
            }

            int patternCount = (hasBrickWall ? 1 : 0) + (hasTrap ? 1 : 0) + (hasExhaust ? 1 : 0) + (hasStack ? 1 : 0);
            if (patternCount >= 2) score += 1;

            int patternPoints = score - zonePoints - cvdPoints;
            if (withEmaTrend)  score += 1;
            if (atBandExtreme) score += 1;

            // Overlapping reference levels contribute at most one point beside a directional zone.
            if ((context & referenceLevels) != 0 && (effort || (context & directionalZones) != 0))
                score++;

            int extraPoints = score - zonePoints - cvdPoints - patternPoints;
            score = Math.Min(10, score);

            void Record(string decision)
            {
                if (!CollectCandidateAudit || (!hasAnyPattern && !(zoneSig > 0 && cvdSig >= 2 && barConfirmsDirection))) return;
                var audit = new CandidateAudit
                {
                    Direction = isBull ? 1 : -1, Score = score, ZonePoints = zonePoints, CvdPoints = cvdPoints,
                    PatternPoints = patternPoints, ExtraPoints = extraPoints, Pattern = patternName,
                    Sources = (effort ? "EFF " : "") + context, Decision = decision
                };
                if (isBull) BullAudit = audit; else BearAudit = audit;
            }

            if (RequireCvdDivergence && cvdSig < _effMinCvdTier)
            { Record("CVD below minimum"); return; }
            if (!hasAnyPattern && !(zoneSig > 0 && cvdSig >= 2 && barConfirmsDirection))
            { Record("No qualifying pattern"); return; }
            if (RequireEffortZone && zoneSig == 0 && !isExtremeOverride)
            { Record("No qualifying zone"); return; }
            if (!speedAllowsFade && !hasBrickWall)
            { Record("Bar too fast"); return; }
            if (EngineMode == SniperExecutionMode.ConfirmedHook && !velTurn && !hasBrickWall && !isExtremeOverride)
            { Record("No velocity hook"); return; }
            if (EngineMode == SniperExecutionMode.HybridZoneAndExtremes && zoneSig == 0 && !isExtremeOverride && (!velTurn || !atBandExtreme))
            { Record("No extreme or velocity hook"); return; }
            if (_effUseEmaBias && !withEmaTrend && !isExtremeOverride)
            {
                bool isFreshOrSweep = (zoneSig == 5 || zoneSig == 4 || zoneSig == 2);
                if (!isFreshOrSweep && cvdSig < 3)
                { Record("EMA bias"); return; }
            }

            if (score < MinConfluenceScore) { Record("Score below minimum"); return; }

            bool isSweep = (zoneSig == 5);
            string sigKey = isExtremeOverride
                ? $"{patternName}_EXT"
                : (isSweep && patternName != "SWEEP" ? $"{patternName}_SWP" : patternName);

            if (SameDirCooldownBars > 0)
            {
                if (isBull && (CurrentBar - _lastBullSigBar) <= SameDirCooldownBars)
                {
                    if (_effStrictExtremeCooldown && Low[0] >= _lastBullSigLow) { Record("Cooldown"); return; }
                    if (!_effStrictExtremeCooldown && sigKey == _lastBullSigKey) { Record("Cooldown"); return; }
                }
                else if (!isBull && (CurrentBar - _lastBearSigBar) <= SameDirCooldownBars)
                {
                    if (_effStrictExtremeCooldown && High[0] <= _lastBearSigHigh) { Record("Cooldown"); return; }
                    if (!_effStrictExtremeCooldown && sigKey == _lastBearSigKey) { Record("Cooldown"); return; }
                }
            }

            if (Math.Abs(_confluenceScore[0]) >= score) { Record("Other side selected"); return; }

            Record("Eligible");
            int tier = (score >= 8 && cvdSig >= 2) ? 3 : (score >= 6 ? 2 : 1);
            _confluenceScore[0] = isBull ? score : -score;
            _masterSignal[0]    = isBull ? tier : -tier;

            if (isBull)
            {
                _lastBullSigBar = CurrentBar;
                _lastBullSigLow = Low[0];
                _lastBullSigKey = sigKey;
            }
            else
            {
                _lastBearSigBar  = CurrentBar;
                _lastBearSigHigh = High[0];
                _lastBearSigKey  = sigKey;
            }

            double atrOffset  = Math.Max(_atr[0] * 0.45, TickSize * 8);
            string uniqueTag  = (isBull ? "OFSE_Bull_" : "OFSE_Bear_") + CurrentBar;
            double yPosArrow  = isBull ? Low[0] - (TickSize * 2) : High[0] + (TickSize * 2);
            double yPosText   = isBull ? Low[0] - atrOffset : High[0] + atrOffset;

            Brush drawBrush = isExtremeOverride
                ? Brushes.White
                : (tier == 3 ? _sniperColor : (isBull ? _bullColor : _bearColor));

            string tierPrefix = tier == 3 ? "A+" : (tier == 2 ? "A" : "B");
            string zoneTag    = isExtremeOverride ? " EXT"
                              : isSweep ? (patternName == "SWEEP" ? "" : " SWP")
                              : (zoneSig == 1 || zoneSig == 2) ? " FR" : "";
            string originTag  = usedZoneOriginCvd ? " Z" : "";
            string scorePart  = ShowScoreLabel ? $" [{score}]" : "";
            string label      = $"{tierPrefix} {patternName}{zoneTag}{originTag}{scorePart}";

            if (HostedByContextBrain)
            {
                string location = context.ToString().Replace("Absorption", "ABS").Replace("Imbalance", "IMB").Replace("Hvn", "HVN")
                    .Replace("Retest50", "50%").Replace("AnchoredVwap", "AVWAP")
                    .Replace("VwapBand", "VWAP σ").Replace("Vwap", "VWAP")
                    .Replace("ProfilePoc", "POC").Replace("ProfileVah", "VAH").Replace("ProfileVal", "VAL").Replace("DeltaProfile", "Δ PROFILE").Replace("TapeProgress", "TAPE");
                string sources = effort && context != ContextZones.None ? "EFF+" + location
                    : effort ? "EFF" : context != ContextZones.None ? location : "EXT";
                HostedSignalLabel = $"{tierPrefix} {patternName} {score}/10 · {sources}";
                return;
            }

            if (isBull)
                Draw.TriangleUp(this, uniqueTag + "Arr", false, 0, yPosArrow, drawBrush);
            else
                Draw.TriangleDown(this, uniqueTag + "Arr", false, 0, yPosArrow, drawBrush);

            Draw.Text(this, uniqueTag + "Txt", false, label, 0, yPosText, 0,
                drawBrush, _labelFont, TextAlignment.Center,
                Brushes.Transparent, Brushes.Black, 75);

            if (EnableAlerts && tier >= 2 && State == State.Realtime)
            {
                Alert($"OFSE_Alert_{CurrentBar}", Priority.High,
                    $"{Instrument.FullName}: {(isBull ? "LONG" : "SHORT")} {label}",
                    NinjaTrader.Core.Globals.InstallDir + @"\sounds\Alert1.wav", 5, Brushes.Black, drawBrush);
            }
        }
        #endregion

        #region SharpDX Zone Rendering
        protected override void OnRender(ChartControl chartControl, ChartScale chartScale)
        {
            base.OnRender(chartControl, chartScale);

            if (HostedByContextBrain || !ShowEffortZones || Bars == null || chartControl == null || chartScale == null || ChartBars == null) return;
            if (_zones == null || _zones.Count == 0) return;

            System.Windows.Media.Color askWpf       = (AskColor as SolidColorBrush)?.Color ?? Colors.Lime;
            System.Windows.Media.Color bidWpf       = (BidColor as SolidColorBrush)?.Color ?? Colors.BlueViolet;
            System.Windows.Media.Color askBorderWpf = (AskBorderColor as SolidColorBrush)?.Color ?? Colors.DeepSkyBlue;
            System.Windows.Media.Color bidBorderWpf = (BidBorderColor as SolidColorBrush)?.Color ?? Colors.Red;

            var askColorDx  = new SharpDX.Color(askWpf.R, askWpf.G, askWpf.B, (byte)(255 * ZoneOpacity / 100));
            var bidColorDx  = new SharpDX.Color(bidWpf.R, bidWpf.G, bidWpf.B, (byte)(255 * ZoneOpacity / 100));
            var askBorderDx = new SharpDX.Color(askBorderWpf.R, askBorderWpf.G, askBorderWpf.B, askBorderWpf.A);
            var bidBorderDx = new SharpDX.Color(bidBorderWpf.R, bidBorderWpf.G, bidBorderWpf.B, bidBorderWpf.A);

            using (var askFillBrush   = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, askColorDx))
            using (var bidFillBrush   = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, bidColorDx))
            using (var askBorderBrush = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, askBorderDx))
            using (var bidBorderBrush = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, bidBorderDx))
            {
                foreach (EffortZoneItem zone in _zones)
                {
                    int endBar = zone.EndBar < 0 ? ChartBars.ToIndex : Math.Min(zone.EndBar, ChartBars.ToIndex);
                    if (endBar < ChartBars.FromIndex && zone.EndBar >= 0) continue;
                    if (zone.StartBar > ChartBars.ToIndex) continue;

                    float x1      = chartControl.GetXByBarIndex(ChartBars, zone.StartBar);
                    float x2      = zone.EndBar < 0 ? chartControl.CanvasRight : chartControl.GetXByBarIndex(ChartBars, zone.EndBar);
                    float y1      = chartScale.GetYByValue(zone.Top);
                    float y2      = chartScale.GetYByValue(zone.Bottom);
                    float topY    = Math.Min(y1, y2);
                    float bottomY = Math.Max(y1, y2);
                    float leftX   = Math.Min(x1, x2);
                    float rightX  = Math.Max(x1, x2);

                    var rect   = new RectangleF(leftX, topY, Math.Max(1f, rightX - leftX), Math.Max(1f, bottomY - topY));
                    var fill   = zone.IsBullish ? askFillBrush : bidFillBrush;
                    var border = zone.IsBullish ? askBorderBrush : bidBorderBrush;

                    RenderTarget.FillRectangle(rect, fill);
                    if (DrawBorder)
                        RenderTarget.DrawRectangle(rect, border, ZoneLineWidth);
                }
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
		private OrderFlowSniperEngine[] cacheOrderFlowSniperEngine;
		public OrderFlowSniperEngine OrderFlowSniperEngine(SniperSignalProfile signalProfile, SniperExecutionMode engineMode, bool requireEffortZone, bool requireCvdDivergence, bool enableZoneOriginCvdDiv, int zoneOriginMinCvdSpread, bool allowAPlusExtremeOverride, double extremeVwapStdDev, int minConfluenceScore, int minFadeBarSeconds, int sameDirCooldownBars, int directTouchToleranceTicks, int frontRunProximityTicks, int minAgeForFrontRunBars, int sweepGraceBars, int maxSweepOvershootTicks, bool extendZonesInfinitely, bool showEffortZones, bool showEma20, int minDeltaThreshold, double imbalanceRatio, int exhaustionPrintMax, bool enableTrap, bool enableExhaustion, bool enableBrickWall, bool enableStacked, bool enableInternalCvd, int cvdMinSpread, int cvdStrongSpread, int cvdMacroLookback, bool showCvdDots, Brush askColor, Brush bidColor, int zoneOpacity, bool drawBorder, int zoneLineWidth, Brush askBorderColor, Brush bidBorderColor, bool showScoreLabel, bool enableAlerts, int customMinCvdTier, int customAbsorptionMinCvd, int customMaxZoneTouches, bool customUseEmaBias, bool customStrictExtremeCooldown, int customCvdSyncBars)
		{
			return OrderFlowSniperEngine(Input, signalProfile, engineMode, requireEffortZone, requireCvdDivergence, enableZoneOriginCvdDiv, zoneOriginMinCvdSpread, allowAPlusExtremeOverride, extremeVwapStdDev, minConfluenceScore, minFadeBarSeconds, sameDirCooldownBars, directTouchToleranceTicks, frontRunProximityTicks, minAgeForFrontRunBars, sweepGraceBars, maxSweepOvershootTicks, extendZonesInfinitely, showEffortZones, showEma20, minDeltaThreshold, imbalanceRatio, exhaustionPrintMax, enableTrap, enableExhaustion, enableBrickWall, enableStacked, enableInternalCvd, cvdMinSpread, cvdStrongSpread, cvdMacroLookback, showCvdDots, askColor, bidColor, zoneOpacity, drawBorder, zoneLineWidth, askBorderColor, bidBorderColor, showScoreLabel, enableAlerts, customMinCvdTier, customAbsorptionMinCvd, customMaxZoneTouches, customUseEmaBias, customStrictExtremeCooldown, customCvdSyncBars);
		}

		public OrderFlowSniperEngine OrderFlowSniperEngine(ISeries<double> input, SniperSignalProfile signalProfile, SniperExecutionMode engineMode, bool requireEffortZone, bool requireCvdDivergence, bool enableZoneOriginCvdDiv, int zoneOriginMinCvdSpread, bool allowAPlusExtremeOverride, double extremeVwapStdDev, int minConfluenceScore, int minFadeBarSeconds, int sameDirCooldownBars, int directTouchToleranceTicks, int frontRunProximityTicks, int minAgeForFrontRunBars, int sweepGraceBars, int maxSweepOvershootTicks, bool extendZonesInfinitely, bool showEffortZones, bool showEma20, int minDeltaThreshold, double imbalanceRatio, int exhaustionPrintMax, bool enableTrap, bool enableExhaustion, bool enableBrickWall, bool enableStacked, bool enableInternalCvd, int cvdMinSpread, int cvdStrongSpread, int cvdMacroLookback, bool showCvdDots, Brush askColor, Brush bidColor, int zoneOpacity, bool drawBorder, int zoneLineWidth, Brush askBorderColor, Brush bidBorderColor, bool showScoreLabel, bool enableAlerts, int customMinCvdTier, int customAbsorptionMinCvd, int customMaxZoneTouches, bool customUseEmaBias, bool customStrictExtremeCooldown, int customCvdSyncBars)
		{
			if (cacheOrderFlowSniperEngine != null)
				for (int idx = 0; idx < cacheOrderFlowSniperEngine.Length; idx++)
					if (cacheOrderFlowSniperEngine[idx] != null && cacheOrderFlowSniperEngine[idx].SignalProfile == signalProfile && cacheOrderFlowSniperEngine[idx].EngineMode == engineMode && cacheOrderFlowSniperEngine[idx].RequireEffortZone == requireEffortZone && cacheOrderFlowSniperEngine[idx].RequireCvdDivergence == requireCvdDivergence && cacheOrderFlowSniperEngine[idx].EnableZoneOriginCvdDiv == enableZoneOriginCvdDiv && cacheOrderFlowSniperEngine[idx].ZoneOriginMinCvdSpread == zoneOriginMinCvdSpread && cacheOrderFlowSniperEngine[idx].AllowAPlusExtremeOverride == allowAPlusExtremeOverride && cacheOrderFlowSniperEngine[idx].ExtremeVwapStdDev == extremeVwapStdDev && cacheOrderFlowSniperEngine[idx].MinConfluenceScore == minConfluenceScore && cacheOrderFlowSniperEngine[idx].MinFadeBarSeconds == minFadeBarSeconds && cacheOrderFlowSniperEngine[idx].SameDirCooldownBars == sameDirCooldownBars && cacheOrderFlowSniperEngine[idx].DirectTouchToleranceTicks == directTouchToleranceTicks && cacheOrderFlowSniperEngine[idx].FrontRunProximityTicks == frontRunProximityTicks && cacheOrderFlowSniperEngine[idx].MinAgeForFrontRunBars == minAgeForFrontRunBars && cacheOrderFlowSniperEngine[idx].SweepGraceBars == sweepGraceBars && cacheOrderFlowSniperEngine[idx].MaxSweepOvershootTicks == maxSweepOvershootTicks && cacheOrderFlowSniperEngine[idx].ExtendZonesInfinitely == extendZonesInfinitely && cacheOrderFlowSniperEngine[idx].ShowEffortZones == showEffortZones && cacheOrderFlowSniperEngine[idx].ShowEma20 == showEma20 && cacheOrderFlowSniperEngine[idx].MinDeltaThreshold == minDeltaThreshold && cacheOrderFlowSniperEngine[idx].ImbalanceRatio == imbalanceRatio && cacheOrderFlowSniperEngine[idx].ExhaustionPrintMax == exhaustionPrintMax && cacheOrderFlowSniperEngine[idx].EnableTrap == enableTrap && cacheOrderFlowSniperEngine[idx].EnableExhaustion == enableExhaustion && cacheOrderFlowSniperEngine[idx].EnableBrickWall == enableBrickWall && cacheOrderFlowSniperEngine[idx].EnableStacked == enableStacked && cacheOrderFlowSniperEngine[idx].EnableInternalCvd == enableInternalCvd && cacheOrderFlowSniperEngine[idx].CvdMinSpread == cvdMinSpread && cacheOrderFlowSniperEngine[idx].CvdStrongSpread == cvdStrongSpread && cacheOrderFlowSniperEngine[idx].CvdMacroLookback == cvdMacroLookback && cacheOrderFlowSniperEngine[idx].ShowCvdDots == showCvdDots && cacheOrderFlowSniperEngine[idx].AskColor == askColor && cacheOrderFlowSniperEngine[idx].BidColor == bidColor && cacheOrderFlowSniperEngine[idx].ZoneOpacity == zoneOpacity && cacheOrderFlowSniperEngine[idx].DrawBorder == drawBorder && cacheOrderFlowSniperEngine[idx].ZoneLineWidth == zoneLineWidth && cacheOrderFlowSniperEngine[idx].AskBorderColor == askBorderColor && cacheOrderFlowSniperEngine[idx].BidBorderColor == bidBorderColor && cacheOrderFlowSniperEngine[idx].ShowScoreLabel == showScoreLabel && cacheOrderFlowSniperEngine[idx].EnableAlerts == enableAlerts && cacheOrderFlowSniperEngine[idx].CustomMinCvdTier == customMinCvdTier && cacheOrderFlowSniperEngine[idx].CustomAbsorptionMinCvd == customAbsorptionMinCvd && cacheOrderFlowSniperEngine[idx].CustomMaxZoneTouches == customMaxZoneTouches && cacheOrderFlowSniperEngine[idx].CustomUseEmaBias == customUseEmaBias && cacheOrderFlowSniperEngine[idx].CustomStrictExtremeCooldown == customStrictExtremeCooldown && cacheOrderFlowSniperEngine[idx].CustomCvdSyncBars == customCvdSyncBars && cacheOrderFlowSniperEngine[idx].EqualsInput(input))
						return cacheOrderFlowSniperEngine[idx];
			return CacheIndicator<OrderFlowSniperEngine>(new OrderFlowSniperEngine(){ SignalProfile = signalProfile, EngineMode = engineMode, RequireEffortZone = requireEffortZone, RequireCvdDivergence = requireCvdDivergence, EnableZoneOriginCvdDiv = enableZoneOriginCvdDiv, ZoneOriginMinCvdSpread = zoneOriginMinCvdSpread, AllowAPlusExtremeOverride = allowAPlusExtremeOverride, ExtremeVwapStdDev = extremeVwapStdDev, MinConfluenceScore = minConfluenceScore, MinFadeBarSeconds = minFadeBarSeconds, SameDirCooldownBars = sameDirCooldownBars, DirectTouchToleranceTicks = directTouchToleranceTicks, FrontRunProximityTicks = frontRunProximityTicks, MinAgeForFrontRunBars = minAgeForFrontRunBars, SweepGraceBars = sweepGraceBars, MaxSweepOvershootTicks = maxSweepOvershootTicks, ExtendZonesInfinitely = extendZonesInfinitely, ShowEffortZones = showEffortZones, ShowEma20 = showEma20, MinDeltaThreshold = minDeltaThreshold, ImbalanceRatio = imbalanceRatio, ExhaustionPrintMax = exhaustionPrintMax, EnableTrap = enableTrap, EnableExhaustion = enableExhaustion, EnableBrickWall = enableBrickWall, EnableStacked = enableStacked, EnableInternalCvd = enableInternalCvd, CvdMinSpread = cvdMinSpread, CvdStrongSpread = cvdStrongSpread, CvdMacroLookback = cvdMacroLookback, ShowCvdDots = showCvdDots, AskColor = askColor, BidColor = bidColor, ZoneOpacity = zoneOpacity, DrawBorder = drawBorder, ZoneLineWidth = zoneLineWidth, AskBorderColor = askBorderColor, BidBorderColor = bidBorderColor, ShowScoreLabel = showScoreLabel, EnableAlerts = enableAlerts, CustomMinCvdTier = customMinCvdTier, CustomAbsorptionMinCvd = customAbsorptionMinCvd, CustomMaxZoneTouches = customMaxZoneTouches, CustomUseEmaBias = customUseEmaBias, CustomStrictExtremeCooldown = customStrictExtremeCooldown, CustomCvdSyncBars = customCvdSyncBars }, input, ref cacheOrderFlowSniperEngine);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.OrderFlowSniperEngine OrderFlowSniperEngine(SniperSignalProfile signalProfile, SniperExecutionMode engineMode, bool requireEffortZone, bool requireCvdDivergence, bool enableZoneOriginCvdDiv, int zoneOriginMinCvdSpread, bool allowAPlusExtremeOverride, double extremeVwapStdDev, int minConfluenceScore, int minFadeBarSeconds, int sameDirCooldownBars, int directTouchToleranceTicks, int frontRunProximityTicks, int minAgeForFrontRunBars, int sweepGraceBars, int maxSweepOvershootTicks, bool extendZonesInfinitely, bool showEffortZones, bool showEma20, int minDeltaThreshold, double imbalanceRatio, int exhaustionPrintMax, bool enableTrap, bool enableExhaustion, bool enableBrickWall, bool enableStacked, bool enableInternalCvd, int cvdMinSpread, int cvdStrongSpread, int cvdMacroLookback, bool showCvdDots, Brush askColor, Brush bidColor, int zoneOpacity, bool drawBorder, int zoneLineWidth, Brush askBorderColor, Brush bidBorderColor, bool showScoreLabel, bool enableAlerts, int customMinCvdTier, int customAbsorptionMinCvd, int customMaxZoneTouches, bool customUseEmaBias, bool customStrictExtremeCooldown, int customCvdSyncBars)
		{
			return indicator.OrderFlowSniperEngine(Input, signalProfile, engineMode, requireEffortZone, requireCvdDivergence, enableZoneOriginCvdDiv, zoneOriginMinCvdSpread, allowAPlusExtremeOverride, extremeVwapStdDev, minConfluenceScore, minFadeBarSeconds, sameDirCooldownBars, directTouchToleranceTicks, frontRunProximityTicks, minAgeForFrontRunBars, sweepGraceBars, maxSweepOvershootTicks, extendZonesInfinitely, showEffortZones, showEma20, minDeltaThreshold, imbalanceRatio, exhaustionPrintMax, enableTrap, enableExhaustion, enableBrickWall, enableStacked, enableInternalCvd, cvdMinSpread, cvdStrongSpread, cvdMacroLookback, showCvdDots, askColor, bidColor, zoneOpacity, drawBorder, zoneLineWidth, askBorderColor, bidBorderColor, showScoreLabel, enableAlerts, customMinCvdTier, customAbsorptionMinCvd, customMaxZoneTouches, customUseEmaBias, customStrictExtremeCooldown, customCvdSyncBars);
		}

		public Indicators.OrderFlowSniperEngine OrderFlowSniperEngine(ISeries<double> input , SniperSignalProfile signalProfile, SniperExecutionMode engineMode, bool requireEffortZone, bool requireCvdDivergence, bool enableZoneOriginCvdDiv, int zoneOriginMinCvdSpread, bool allowAPlusExtremeOverride, double extremeVwapStdDev, int minConfluenceScore, int minFadeBarSeconds, int sameDirCooldownBars, int directTouchToleranceTicks, int frontRunProximityTicks, int minAgeForFrontRunBars, int sweepGraceBars, int maxSweepOvershootTicks, bool extendZonesInfinitely, bool showEffortZones, bool showEma20, int minDeltaThreshold, double imbalanceRatio, int exhaustionPrintMax, bool enableTrap, bool enableExhaustion, bool enableBrickWall, bool enableStacked, bool enableInternalCvd, int cvdMinSpread, int cvdStrongSpread, int cvdMacroLookback, bool showCvdDots, Brush askColor, Brush bidColor, int zoneOpacity, bool drawBorder, int zoneLineWidth, Brush askBorderColor, Brush bidBorderColor, bool showScoreLabel, bool enableAlerts, int customMinCvdTier, int customAbsorptionMinCvd, int customMaxZoneTouches, bool customUseEmaBias, bool customStrictExtremeCooldown, int customCvdSyncBars)
		{
			return indicator.OrderFlowSniperEngine(input, signalProfile, engineMode, requireEffortZone, requireCvdDivergence, enableZoneOriginCvdDiv, zoneOriginMinCvdSpread, allowAPlusExtremeOverride, extremeVwapStdDev, minConfluenceScore, minFadeBarSeconds, sameDirCooldownBars, directTouchToleranceTicks, frontRunProximityTicks, minAgeForFrontRunBars, sweepGraceBars, maxSweepOvershootTicks, extendZonesInfinitely, showEffortZones, showEma20, minDeltaThreshold, imbalanceRatio, exhaustionPrintMax, enableTrap, enableExhaustion, enableBrickWall, enableStacked, enableInternalCvd, cvdMinSpread, cvdStrongSpread, cvdMacroLookback, showCvdDots, askColor, bidColor, zoneOpacity, drawBorder, zoneLineWidth, askBorderColor, bidBorderColor, showScoreLabel, enableAlerts, customMinCvdTier, customAbsorptionMinCvd, customMaxZoneTouches, customUseEmaBias, customStrictExtremeCooldown, customCvdSyncBars);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.OrderFlowSniperEngine OrderFlowSniperEngine(SniperSignalProfile signalProfile, SniperExecutionMode engineMode, bool requireEffortZone, bool requireCvdDivergence, bool enableZoneOriginCvdDiv, int zoneOriginMinCvdSpread, bool allowAPlusExtremeOverride, double extremeVwapStdDev, int minConfluenceScore, int minFadeBarSeconds, int sameDirCooldownBars, int directTouchToleranceTicks, int frontRunProximityTicks, int minAgeForFrontRunBars, int sweepGraceBars, int maxSweepOvershootTicks, bool extendZonesInfinitely, bool showEffortZones, bool showEma20, int minDeltaThreshold, double imbalanceRatio, int exhaustionPrintMax, bool enableTrap, bool enableExhaustion, bool enableBrickWall, bool enableStacked, bool enableInternalCvd, int cvdMinSpread, int cvdStrongSpread, int cvdMacroLookback, bool showCvdDots, Brush askColor, Brush bidColor, int zoneOpacity, bool drawBorder, int zoneLineWidth, Brush askBorderColor, Brush bidBorderColor, bool showScoreLabel, bool enableAlerts, int customMinCvdTier, int customAbsorptionMinCvd, int customMaxZoneTouches, bool customUseEmaBias, bool customStrictExtremeCooldown, int customCvdSyncBars)
		{
			return indicator.OrderFlowSniperEngine(Input, signalProfile, engineMode, requireEffortZone, requireCvdDivergence, enableZoneOriginCvdDiv, zoneOriginMinCvdSpread, allowAPlusExtremeOverride, extremeVwapStdDev, minConfluenceScore, minFadeBarSeconds, sameDirCooldownBars, directTouchToleranceTicks, frontRunProximityTicks, minAgeForFrontRunBars, sweepGraceBars, maxSweepOvershootTicks, extendZonesInfinitely, showEffortZones, showEma20, minDeltaThreshold, imbalanceRatio, exhaustionPrintMax, enableTrap, enableExhaustion, enableBrickWall, enableStacked, enableInternalCvd, cvdMinSpread, cvdStrongSpread, cvdMacroLookback, showCvdDots, askColor, bidColor, zoneOpacity, drawBorder, zoneLineWidth, askBorderColor, bidBorderColor, showScoreLabel, enableAlerts, customMinCvdTier, customAbsorptionMinCvd, customMaxZoneTouches, customUseEmaBias, customStrictExtremeCooldown, customCvdSyncBars);
		}

		public Indicators.OrderFlowSniperEngine OrderFlowSniperEngine(ISeries<double> input , SniperSignalProfile signalProfile, SniperExecutionMode engineMode, bool requireEffortZone, bool requireCvdDivergence, bool enableZoneOriginCvdDiv, int zoneOriginMinCvdSpread, bool allowAPlusExtremeOverride, double extremeVwapStdDev, int minConfluenceScore, int minFadeBarSeconds, int sameDirCooldownBars, int directTouchToleranceTicks, int frontRunProximityTicks, int minAgeForFrontRunBars, int sweepGraceBars, int maxSweepOvershootTicks, bool extendZonesInfinitely, bool showEffortZones, bool showEma20, int minDeltaThreshold, double imbalanceRatio, int exhaustionPrintMax, bool enableTrap, bool enableExhaustion, bool enableBrickWall, bool enableStacked, bool enableInternalCvd, int cvdMinSpread, int cvdStrongSpread, int cvdMacroLookback, bool showCvdDots, Brush askColor, Brush bidColor, int zoneOpacity, bool drawBorder, int zoneLineWidth, Brush askBorderColor, Brush bidBorderColor, bool showScoreLabel, bool enableAlerts, int customMinCvdTier, int customAbsorptionMinCvd, int customMaxZoneTouches, bool customUseEmaBias, bool customStrictExtremeCooldown, int customCvdSyncBars)
		{
			return indicator.OrderFlowSniperEngine(input, signalProfile, engineMode, requireEffortZone, requireCvdDivergence, enableZoneOriginCvdDiv, zoneOriginMinCvdSpread, allowAPlusExtremeOverride, extremeVwapStdDev, minConfluenceScore, minFadeBarSeconds, sameDirCooldownBars, directTouchToleranceTicks, frontRunProximityTicks, minAgeForFrontRunBars, sweepGraceBars, maxSweepOvershootTicks, extendZonesInfinitely, showEffortZones, showEma20, minDeltaThreshold, imbalanceRatio, exhaustionPrintMax, enableTrap, enableExhaustion, enableBrickWall, enableStacked, enableInternalCvd, cvdMinSpread, cvdStrongSpread, cvdMacroLookback, showCvdDots, askColor, bidColor, zoneOpacity, drawBorder, zoneLineWidth, askBorderColor, bidBorderColor, showScoreLabel, enableAlerts, customMinCvdTier, customAbsorptionMinCvd, customMaxZoneTouches, customUseEmaBias, customStrictExtremeCooldown, customCvdSyncBars);
		}
	}
}

#endregion
