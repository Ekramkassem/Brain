#region Using declarations
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.ComponentModel.DataAnnotations;
using System.Linq;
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

namespace NinjaTrader.NinjaScript.Indicators
{
    public class CVDDivergencePro : Indicator
    {
        #region Internal Types & Variables
        private class SwingPoint
        {
            public int BarIdx;
            public double Price;
            public double Cvd;
            public bool IsMacro;
        }

        private NinjaTrader.NinjaScript.BarsTypes.VolumetricBarsType volBars;
        private Bollinger bb;
        private Gui.Tools.SimpleFont labelFont;

        private Series<double> cvdOpen;
        private Series<double> cvdHigh;
        private Series<double> cvdLow;
        private Series<double> cvdClose;
        private Series<int> signalScore;
        private Series<int> divMode; // 0 = None, 1 = Classic, 2 = Absorption, 3 = Exhaustion Sweep

        private List<SwingPoint> swingHighs;
        private List<SwingPoint> swingLows;

        // Wave peak/trough trackers: repaint ONLY while price pushes to a true higher high / lower low
        private int activeBearWaveId;
        private int activeBearWaveLastBar;
        private double activeBearWavePeakPrice;

        private int activeBullWaveId;
        private int activeBullWaveLastBar;
        private double activeBullWaveTroughPrice;
        #endregion

        #region Public Series for Automation Strategy
        // Positive: +1 (B), +2 (A), +3 (A+) | Negative: -1 (B), -2 (A), -3 (A+)
        [Browsable(false)]
        [XmlIgnore]
        public Series<int> SignalScore => signalScore;

        // 1 = Classic Div, 2 = Absorption Div, 3 = Exhaustion Push Div
        [Browsable(false)]
        [XmlIgnore]
        public Series<int> DivMode => divMode;
        #endregion

        #region Properties
        [NinjaScriptProperty]
        [Display(Name = "Reset CVD Daily", Order = 1, GroupName = "1. CVD Settings")]
        public bool ResetDaily { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "Show Zero Line", Order = 2, GroupName = "1. CVD Settings")]
        public bool ShowZeroLine { get; set; }

        [Range(1, 10)]
        [NinjaScriptProperty]
        [Display(Name = "Swing Pivot Strength", Order = 1, GroupName = "2. Swing Lookbacks")]
        public int SwingStrength { get; set; }

        [Range(6, 55)]
        [NinjaScriptProperty]
        [Display(Name = "Nearby Max Lookback Bars", Order = 2, GroupName = "2. Swing Lookbacks")]
        public int MaxNearbyLookback { get; set; }

        [Range(2, 15)]
        [NinjaScriptProperty]
        [Display(Name = "Macro Swing Strength", Order = 3, GroupName = "2. Swing Lookbacks")]
        public int MacroStrength { get; set; }

        [Range(30, 250)]
        [NinjaScriptProperty]
        [Display(Name = "Macro Max Lookback Bars", Order = 4, GroupName = "2. Swing Lookbacks")]
        public int MaxMacroLookback { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "Enable Classic Exhaustion Div", Order = 1, GroupName = "3. Divergence Filters")]
        public bool EnableClassicDiv { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "Enable Absorption Div (Effort vs Result)", Order = 2, GroupName = "3. Divergence Filters")]
        public bool EnableAbsorptionDiv { get; set; }

        [Range(10, 5000)]
        [NinjaScriptProperty]
        [Display(Name = "Min CVD Spread (Delta Diff)", Order = 3, GroupName = "3. Divergence Filters")]
        public int MinCvdDiff { get; set; }

        [Range(40, 10000)]
        [NinjaScriptProperty]
        [Display(Name = "Strong CVD Spread (A+ Bonus)", Order = 4, GroupName = "3. Divergence Filters")]
        public int StrongCvdDiff { get; set; }

        [Range(0, 6)]
        [NinjaScriptProperty]
        [Display(Name = "Classic Equal Tolerance (Ticks)", Description = "0 = Classic Bearish Div strictly requires Price >= Prior Peak", Order = 5, GroupName = "3. Divergence Filters")]
        public int ClassicEqualTicks { get; set; }

        [Range(0, 40)]
        [NinjaScriptProperty]
        [Display(Name = "Absorption Equal Tolerance (Ticks)", Order = 6, GroupName = "3. Divergence Filters")]
        public int AbsorptionToleranceTicks { get; set; }

        [Range(4, 150)]
        [NinjaScriptProperty]
        [Display(Name = "Max Absorption Price Stall (Ticks)", Order = 7, GroupName = "3. Divergence Filters")]
        public int MaxAbsorptionStallTicks { get; set; }

        [Range(0, 50)]
        [NinjaScriptProperty]
        [Display(Name = "Exhaustion Print Max (Footprint Filter)", Order = 8, GroupName = "3. Divergence Filters")]
        public int ExhaustionPrintMax { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "Require Clean Line-of-Sight", Order = 9, GroupName = "3. Divergence Filters")]
        public bool RequireCleanLine { get; set; }

        [Range(0, 40)]
        [NinjaScriptProperty]
        [Display(Name = "Macro Sweep Overshoot Allowance (Ticks)", Description = "Allows distant Macro sweep lines across a minor intermediate peak when CVD divergence is massive", Order = 10, GroupName = "3. Divergence Filters")]
        public int MacroSweepOvershootTicks { get; set; }

        [Range(1, 3)]
        [NinjaScriptProperty]
        [Display(Name = "Min Display Tier (1=B, 2=A, 3=A+)", Order = 11, GroupName = "3. Divergence Filters")]
        public int MinDisplayTier { get; set; }

        [Range(1, 10)]
        [NinjaScriptProperty]
        [Display(Name = "Max Consecutive Merge Bars", Order = 12, GroupName = "3. Divergence Filters")]
        public int MaxWaveMergeBars { get; set; }

        [NinjaScriptProperty]
        [XmlIgnore]
        [Display(Name = "Bull Candle Color", Order = 1, GroupName = "4. Candle & Signal Visuals")]
        public Brush BullCandleBrush { get; set; }

        [Browsable(false)]
        public string BullCandleBrushSerializable
        {
            get => Serialize.BrushToString(BullCandleBrush);
            set => BullCandleBrush = Serialize.StringToBrush(value);
        }

        [NinjaScriptProperty]
        [XmlIgnore]
        [Display(Name = "Bear Candle Color", Order = 2, GroupName = "4. Candle & Signal Visuals")]
        public Brush BearCandleBrush { get; set; }

        [Browsable(false)]
        public string BearCandleBrushSerializable
        {
            get => Serialize.BrushToString(BearCandleBrush);
            set => BearCandleBrush = Serialize.StringToBrush(value);
        }

        [NinjaScriptProperty]
        [XmlIgnore]
        [Display(Name = "Wick Color", Order = 3, GroupName = "4. Candle & Signal Visuals")]
        public Brush WickBrush { get; set; }

        [Browsable(false)]
        public string WickBrushSerializable
        {
            get => Serialize.BrushToString(WickBrush);
            set => WickBrush = Serialize.StringToBrush(value);
        }

        [NinjaScriptProperty]
        [Display(Name = "Show Signal Dot on Price Chart", Order = 4, GroupName = "4. Candle & Signal Visuals")]
        public bool ShowPriceDots { get; set; }

        [Range(1, 30)]
        [NinjaScriptProperty]
        [Display(Name = "Price Dot Offset (Ticks)", Order = 5, GroupName = "4. Candle & Signal Visuals")]
        public int PriceDotOffsetTicks { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "Show Secondary Macro Line on Dual", Order = 6, GroupName = "4. Candle & Signal Visuals")]
        public bool ShowMacroOnDual { get; set; }

        [NinjaScriptProperty]
        [Display(Name = "Show Text Labels", Order = 7, GroupName = "4. Candle & Signal Visuals")]
        public bool ShowLabels { get; set; }

        [NinjaScriptProperty]
        [Browsable(false)]
        public bool EnableAlerts { get; set; }
        #endregion

        protected override void OnStateChange()
        {
            if (State == State.SetDefaults)
            {
                Description                 = "CVD Candlesticks + Exhaustion-Aware Nearby & Macro Sweep Divergence Engine.";
                Name                        = "CVDDivergencePro";
                Calculate                   = Calculate.OnBarClose;
                IsOverlay                   = false;
                IsAutoScale                 = true;
                DisplayInDataBox            = true;
                DrawOnPricePanel            = false;
                PaintPriceMarkers           = true;
                IsSuspendedWhileInactive    = true;
                MaximumBarsLookBack         = MaximumBarsLookBack.Infinite;

                // Tuned for NQ 40-Range Volumetric
                ResetDaily                  = true;
                ShowZeroLine                = true;
                SwingStrength               = 2;
                MaxNearbyLookback           = 38;
                MacroStrength               = 4;
                MaxMacroLookback            = 95;

                EnableClassicDiv            = true;
                EnableAbsorptionDiv         = true;
                MinCvdDiff                  = 35;
                StrongCvdDiff               = 140;
                ClassicEqualTicks           = 0;
                AbsorptionToleranceTicks    = 6;
                MaxAbsorptionStallTicks     = 48;
                ExhaustionPrintMax          = 5;
                RequireCleanLine            = true;
                MacroSweepOvershootTicks    = 24;   // Allows 48-bar structural sweep lines when CVD spread >= 1.5x StrongCvdDiff
                MinDisplayTier              = 2;
                MaxWaveMergeBars            = 5;

                BullCandleBrush             = Brushes.LimeGreen;
                BearCandleBrush             = Brushes.Crimson;
                WickBrush                   = Brushes.Silver;
                ShowPriceDots               = true;
                PriceDotOffsetTicks         = 6;
                ShowMacroOnDual             = false;
                ShowLabels                  = true;
                EnableAlerts                = false;

                AddPlot(new Stroke(Brushes.DodgerBlue, 1), PlotStyle.Line, "CVDClose");
            }
            else if (State == State.DataLoaded)
            {
                cvdOpen     = new Series<double>(this, MaximumBarsLookBack.Infinite);
                cvdHigh     = new Series<double>(this, MaximumBarsLookBack.Infinite);
                cvdLow      = new Series<double>(this, MaximumBarsLookBack.Infinite);
                cvdClose    = new Series<double>(this, MaximumBarsLookBack.Infinite);
                signalScore = new Series<int>(this, MaximumBarsLookBack.Infinite);
                divMode     = new Series<int>(this, MaximumBarsLookBack.Infinite);

                swingHighs  = new List<SwingPoint>();
                swingLows   = new List<SwingPoint>();

                bb          = Bollinger(2, 20);
                labelFont   = new Gui.Tools.SimpleFont("Arial", 9) { Bold = true };

                ResetWaveTrackers();
            }
            else if (State == State.Historical)
            {
                if (swingHighs != null) swingHighs.Clear();
                if (swingLows != null)  swingLows.Clear();
                ResetWaveTrackers();
            }
        }

        private void ResetWaveTrackers()
        {
            activeBearWaveId          = 0;
            activeBearWaveLastBar     = -100;
            activeBearWavePeakPrice   = double.MinValue;

            activeBullWaveId          = 0;
            activeBullWaveLastBar     = -100;
            activeBullWaveTroughPrice = double.MaxValue;
        }

        protected override void OnBarUpdate()
        {
            volBars = Bars.BarsSeries.BarsType as NinjaTrader.NinjaScript.BarsTypes.VolumetricBarsType;
            if (volBars == null)
            {
                Draw.TextFixed(this, "VolErr", "CVDDivergencePro requires a Volumetric Bar Type!",
                    TextPosition.TopLeft, Brushes.Red, new Gui.Tools.SimpleFont("Arial", 13),
                    Brushes.Transparent, Brushes.Transparent, 0);
                return;
            }

            // 1. Session Reset & True Intra-Bar CVD OHLC Calculation
            bool isSessionStart = CurrentBar == 0 || (ResetDaily && Bars.IsFirstBarOfSession);
            if (isSessionStart)
            {
                swingHighs.Clear();
                swingLows.Clear();
            }

            double cOpen  = isSessionStart ? 0.0 : cvdClose[1];
            long barDelta = volBars.Volumes[CurrentBar].BarDelta;
            long maxDelta = volBars.Volumes[CurrentBar].MaxSeenDelta;
            long minDelta = volBars.Volumes[CurrentBar].MinSeenDelta;

            double cClose = cOpen + barDelta;
            double cHigh  = Math.Max(Math.Max(cOpen, cClose), cOpen + maxDelta);
            double cLow   = Math.Min(Math.Min(cOpen, cClose), cOpen + minDelta);

            cvdOpen[0]  = cOpen;
            cvdHigh[0]  = cHigh;
            cvdLow[0]   = cLow;
            cvdClose[0] = cClose;

            Values[0][0]      = cClose;
            PlotBrushes[0][0] = cClose >= cOpen ? BullCandleBrush : BearCandleBrush;

            signalScore[0] = 0;
            divMode[0]     = 0;

            if (CurrentBar < 3) return;

            // 2. Register Confirmed Nearby & Macro Swings
            if (CurrentBar >= SwingStrength * 2 + 1)
                DetectSwing(SwingStrength, false);

            if (CurrentBar >= MacroStrength * 2 + 1)
                DetectSwing(MacroStrength, true);

            int minValidBar = CurrentBar - MaxMacroLookback - 10;
            swingHighs.RemoveAll(s => s.BarIdx < minValidBar);
            swingLows.RemoveAll(s => s.BarIdx < minValidBar);

            if (CurrentBar < 10) return;

            // 3. Evaluate Real-Time Divergences
            long askAtHigh = volBars.Volumes[CurrentBar].GetAskVolumeForPrice(High[0]);
            long bidAtLow  = volBars.Volumes[CurrentBar].GetBidVolumeForPrice(Low[0]);

            EvaluateBearishDivergence(barDelta, askAtHigh);
            EvaluateBullishDivergence(barDelta, bidAtLow);
        }

        private void DetectSwing(int strength, bool isMacro)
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
                AddOrUpgradeSwing(swingHighs, pivotBarIdx, pivotHigh, cvdHigh[strength], isMacro);

            if (isSwingLow)
                AddOrUpgradeSwing(swingLows, pivotBarIdx, pivotLow, cvdLow[strength], isMacro);
        }

        private void AddOrUpgradeSwing(List<SwingPoint> list, int barIdx, double price, double cvd, bool isMacro)
        {
            var existing = list.FirstOrDefault(s => s.BarIdx == barIdx);
            if (existing != null)
            {
                if (isMacro) existing.IsMacro = true;
                return;
            }
            list.Add(new SwingPoint { BarIdx = barIdx, Price = price, Cvd = cvd, IsMacro = isMacro });
        }

        private void EvaluateBearishDivergence(long barDelta, long askAtHigh)
        {
            if (High[0] < MAX(High, 3)[0]) return;

            double classicTol   = ClassicEqualTicks * TickSize;
            double absTol       = AbsorptionToleranceTicks * TickSize;
            bool hasExhaustion  = askAtHigh <= ExhaustionPrintMax;

            SwingPoint bestNearby = null;
            int nearbyType = 0;
            SwingPoint bestMacro = null;
            int macroType = 0;

            for (int i = swingHighs.Count - 1; i >= 0; i--)
            {
                var sw = swingHighs[i];
                int dist = CurrentBar - sw.BarIdx;
                if (dist < 3 || dist > MaxMacroLookback) continue;

                int type = CheckBearishMatch(sw, High[0], cvdHigh[0], classicTol, absTol, hasExhaustion);
                if (type == 0) continue;

                double lineTol = type == 2 ? absTol : classicTol;
                double maxBetween = GetMaxHighBetween(sw.BarIdx);
                bool cleanSight = maxBetween <= Math.Max(sw.Price, High[0]) + lineTol;

                // Allow Macro Sweep across a minor intermediate peak ONLY when CVD spread is massive + exhaustion/rejection
                bool validMacroSweep = dist >= 15
                    && High[0] >= sw.Price - classicTol
                    && Math.Abs(cvdHigh[0] - sw.Cvd) >= StrongCvdDiff * 1.5
                    && maxBetween <= Math.Max(sw.Price, High[0]) + (MacroSweepOvershootTicks * TickSize)
                    && (hasExhaustion || Close[0] < Open[0]);

                if (RequireCleanLine && !cleanSight && !validMacroSweep) continue;

                if (dist <= MaxNearbyLookback && bestNearby == null)
                {
                    bestNearby = sw;
                    nearbyType = type;
                }
                else if (dist > MaxNearbyLookback && (sw.IsMacro || cleanSight || validMacroSweep) && bestMacro == null)
                {
                    bestMacro = sw;
                    macroType = type;
                }

                if (bestNearby != null && bestMacro != null) break;
            }

            if (bestNearby == null && bestMacro == null) return;

            SwingPoint primary = bestNearby ?? bestMacro;
            int primaryType    = bestNearby != null ? nearbyType : macroType;
            bool isDual        = bestNearby != null && bestMacro != null;
            int primaryDist    = CurrentBar - primary.BarIdx;

            double cvdSpread   = Math.Abs(cvdHigh[0] - primary.Cvd);
            double priceDiff   = High[0] - primary.Price;

            // Quality Scoring Engine (1-4 points)
            int rawPoints = 1;
            if (primaryDist >= 8 || isDual || primaryType == 3) rawPoints++;
            if (High[0] >= bb.Upper[0] || hasExhaustion || Close[0] < Open[0] || barDelta < 0)
                rawPoints++;
            if (cvdSpread >= StrongCvdDiff || isDual || (primaryType != 2 && priceDiff >= 16 * TickSize))
                rawPoints++;

            int tier = rawPoints >= 4 ? 3 : (rawPoints == 3 ? 2 : 1);
            if (tier < MinDisplayTier) return;

            bool samePush = (CurrentBar - activeBearWaveLastBar) <= MaxWaveMergeBars;
            if (samePush)
            {
                if (High[0] < activeBearWavePeakPrice) return;
                activeBearWavePeakPrice = High[0];
            }
            else
            {
                activeBearWaveId++;
                activeBearWavePeakPrice = High[0];
            }

            activeBearWaveLastBar = CurrentBar;
            signalScore[0]        = -tier;
            divMode[0]            = primaryType;

            DrawCleanDivergence(activeBearWaveId, primary, primaryType, bestMacro, macroType, isDual, bestNearby == null, cvdHigh[0], false, tier);
        }

        private void EvaluateBullishDivergence(long barDelta, long bidAtLow)
        {
            if (Low[0] > MIN(Low, 3)[0]) return;

            double classicTol   = ClassicEqualTicks * TickSize;
            double absTol       = AbsorptionToleranceTicks * TickSize;
            bool hasExhaustion  = bidAtLow <= ExhaustionPrintMax;

            SwingPoint bestNearby = null;
            int nearbyType = 0;
            SwingPoint bestMacro = null;
            int macroType = 0;

            for (int i = swingLows.Count - 1; i >= 0; i--)
            {
                var sw = swingLows[i];
                int dist = CurrentBar - sw.BarIdx;
                if (dist < 3 || dist > MaxMacroLookback) continue;

                int type = CheckBullishMatch(sw, Low[0], cvdLow[0], classicTol, absTol, hasExhaustion);
                if (type == 0) continue;

                double lineTol = type == 2 ? absTol : classicTol;
                double minBetween = GetMinLowBetween(sw.BarIdx);
                bool cleanSight = minBetween >= Math.Min(sw.Price, Low[0]) - lineTol;

                // Allow Macro Sweep across a minor intermediate trough ONLY when CVD spread is massive + exhaustion/rejection
                bool validMacroSweep = dist >= 15
                    && Low[0] <= sw.Price + classicTol
                    && Math.Abs(cvdLow[0] - sw.Cvd) >= StrongCvdDiff * 1.5
                    && minBetween >= Math.Min(sw.Price, Low[0]) - (MacroSweepOvershootTicks * TickSize)
                    && (hasExhaustion || Close[0] > Open[0]);

                if (RequireCleanLine && !cleanSight && !validMacroSweep) continue;

                if (dist <= MaxNearbyLookback && bestNearby == null)
                {
                    bestNearby = sw;
                    nearbyType = type;
                }
                else if (dist > MaxNearbyLookback && (sw.IsMacro || cleanSight || validMacroSweep) && bestMacro == null)
                {
                    bestMacro = sw;
                    macroType = type;
                }

                if (bestNearby != null && bestMacro != null) break;
            }

            if (bestNearby == null && bestMacro == null) return;

            SwingPoint primary = bestNearby ?? bestMacro;
            int primaryType    = bestNearby != null ? nearbyType : macroType;
            bool isDual        = bestNearby != null && bestMacro != null;
            int primaryDist    = CurrentBar - primary.BarIdx;

            double cvdSpread   = Math.Abs(cvdLow[0] - primary.Cvd);
            double priceDiff   = primary.Price - Low[0];

            // Quality Scoring Engine (1-4 points)
            int rawPoints = 1;
            if (primaryDist >= 8 || isDual || primaryType == 3) rawPoints++;
            if (Low[0] <= bb.Lower[0] || hasExhaustion || Close[0] > Open[0] || barDelta > 0)
                rawPoints++;
            if (cvdSpread >= StrongCvdDiff || isDual || (primaryType != 2 && priceDiff >= 16 * TickSize))
                rawPoints++;

            int tier = rawPoints >= 4 ? 3 : (rawPoints == 3 ? 2 : 1);
            if (tier < MinDisplayTier) return;

            bool samePush = (CurrentBar - activeBullWaveLastBar) <= MaxWaveMergeBars;
            if (samePush)
            {
                if (Low[0] > activeBullWaveTroughPrice) return;
                activeBullWaveTroughPrice = Low[0];
            }
            else
            {
                activeBullWaveId++;
                activeBullWaveTroughPrice = Low[0];
            }

            activeBullWaveLastBar = CurrentBar;
            signalScore[0]        = tier;
            divMode[0]            = primaryType;

            DrawCleanDivergence(activeBullWaveId, primary, primaryType, bestMacro, macroType, isDual, bestNearby == null, cvdLow[0], true, tier);
        }

        private int CheckBearishMatch(SwingPoint prev, double currPrice, double currCvd, double classicTol, double absTol, bool hasExhaustion)
        {
            double pDiff    = currPrice - prev.Price;
            double cDiff    = currCvd - prev.Cvd;
            double maxStall = MaxAbsorptionStallTicks * TickSize;

            // Type 1: Classic Exhaustion (Strict Price HH/EQ, CVD LH >= MinCvdDiff)
            if (EnableClassicDiv && pDiff >= -classicTol && cDiff <= -MinCvdDiff)
                return 1;

            // Type 3: Strong Breakout Sweep + Footprint Exhaustion (Price >= +18 ticks HH, CVD fails to follow)
            if (EnableClassicDiv && hasExhaustion && pDiff >= 18 * TickSize && cDiff <= -15)
                return 3;

            // Type 2: Absorption / Effort vs Result (Price EQ/LH stall, CVD strong HH)
            if (EnableAbsorptionDiv && pDiff <= absTol && pDiff >= -maxStall && cDiff >= MinCvdDiff)
                return 2;

            return 0;
        }

        private int CheckBullishMatch(SwingPoint prev, double currPrice, double currCvd, double classicTol, double absTol, bool hasExhaustion)
        {
            double pDiff    = currPrice - prev.Price;
            double cDiff    = currCvd - prev.Cvd;
            double maxStall = MaxAbsorptionStallTicks * TickSize;

            // Type 1: Classic Exhaustion (Strict Price LL/EQ, CVD HL >= MinCvdDiff)
            if (EnableClassicDiv && pDiff <= classicTol && cDiff >= MinCvdDiff)
                return 1;

            // Type 3: Strong Breakdown Sweep + Footprint Exhaustion (Price >= +18 ticks LL, CVD fails to follow)
            if (EnableClassicDiv && hasExhaustion && pDiff <= -18 * TickSize && cDiff >= 15)
                return 3;

            // Type 2: Absorption / Effort vs Result (Price EQ/HL stall, CVD strong LL)
            if (EnableAbsorptionDiv && pDiff >= -absTol && pDiff <= maxStall && cDiff <= -MinCvdDiff)
                return 2;

            return 0;
        }

        private double GetMaxHighBetween(int startBarIdx)
        {
            double maxH = double.MinValue;
            int barsBack = CurrentBar - startBarIdx;
            for (int b = 1; b < barsBack; b++)
            {
                if (High[b] > maxH) maxH = High[b];
            }
            return maxH;
        }

        private double GetMinLowBetween(int startBarIdx)
        {
            double minL = double.MaxValue;
            int barsBack = CurrentBar - startBarIdx;
            for (int b = 1; b < barsBack; b++)
            {
                if (Low[b] < minL) minL = Low[b];
            }
            return minL;
        }

        private void DrawCleanDivergence(
            int waveId, SwingPoint primary, int primaryType,
            SwingPoint macro, int macroType, bool isDual, bool isMacroOnly,
            double currCvdY, bool isBull, int tier)
        {
            string dirTag      = isBull ? "Bull" : "Bear";
            string lineTag     = $"DivLine_{dirTag}_{waveId}";
            string macroTag    = $"DivMac_{dirTag}_{waveId}";
            string dotTag      = $"DivDot_{dirTag}_{waveId}";
            string lblTag      = $"DivLbl_{dirTag}_{waveId}";
            string priceDotTag = $"DivPriceDot_{dirTag}_{waveId}";

            int barsAgo   = CurrentBar - primary.BarIdx;
            int lineWidth = tier == 3 ? 2 : 1;

            Brush lineBrush = primaryType == 2
                ? (isBull ? Brushes.Gold : Brushes.Orange)
                : (isBull ? Brushes.Cyan : Brushes.Magenta);

            // 1. Primary Clean Line on CVD Panel
            Draw.Line(this, lineTag, false, barsAgo, primary.Cvd, 0, currCvdY, lineBrush, DashStyleHelper.Solid, lineWidth);

            // Optional secondary dashed Macro line
            if (ShowMacroOnDual && isDual && macro != null)
            {
                int macAgo = CurrentBar - macro.BarIdx;
                Brush macBrush = macroType == 2 ? Brushes.Khaki : (isBull ? Brushes.DeepSkyBlue : Brushes.Plum);
                Draw.Line(this, macroTag, false, macAgo, macro.Cvd, 0, currCvdY, macBrush, DashStyleHelper.Dash, 1);
            }
            else
            {
                RemoveDrawObject(macroTag);
            }

            // 2. Anchor Dot on CVD Panel
            Draw.Dot(this, dotTag, false, 0, currCvdY, lineBrush);

            // 3. Compact Label on CVD Panel
            if (ShowLabels)
            {
                string tierTxt = tier == 3 ? "A+" : (tier == 2 ? "A" : "B");
                string modeTxt = primaryType == 2 ? "ABS" : (primaryType == 3 ? "SWP" : "DIV");
                string tagTxt  = isDual ? "★" : (isMacroOnly ? " M" : "");
                string label   = $"{tierTxt} {modeTxt}{tagTxt}";

                int yPixOffset = isBull ? -15 : 15;
                Brush txtBrush = tier == 3 ? Brushes.Yellow : lineBrush;

                Draw.Text(this, lblTag, false, label, 0, currCvdY, yPixOffset,
                    txtBrush, labelFont, System.Windows.TextAlignment.Center,
                    Brushes.Transparent, Brushes.Transparent, 0);
            }

            // 4. Clean Dot on Price Chart (Replaces Candle Coloring)
            if (ShowPriceDots && tier >= 2)
            {
                double priceDotY = isBull
                    ? Low[0]  - (PriceDotOffsetTicks * TickSize)
                    : High[0] + (PriceDotOffsetTicks * TickSize);

                bool prevDrawOnPrice = DrawOnPricePanel;
                try
                {
                    DrawOnPricePanel = true;
                    Draw.Dot(this, priceDotTag, false, 0, priceDotY, lineBrush);
                }
                finally
                {
                    DrawOnPricePanel = prevDrawOnPrice;
                }
            }
        }

        #region Auto-Scale Override & SharpDX CVD Candlestick Rendering
        private long lastPreviewRefresh;

        protected override void OnMarketData(MarketDataEventArgs e)
        {
            if (State != State.Realtime || e.MarketDataType != MarketDataType.Last || ChartControl == null)
                return;

            long now = System.Diagnostics.Stopwatch.GetTimestamp();
            if (now - lastPreviewRefresh < System.Diagnostics.Stopwatch.Frequency / 15) return;
            lastPreviewRefresh = now;
            ForceRefresh();
        }

        private bool TryGetCvdCandle(int index, out double open, out double high, out double low, out double close)
        {
            open = high = low = close = 0;
            if (cvdOpen.IsValidDataPointAt(index) && cvdHigh.IsValidDataPointAt(index)
                && cvdLow.IsValidDataPointAt(index) && cvdClose.IsValidDataPointAt(index))
            {
                open = cvdOpen.GetValueAt(index);
                high = cvdHigh.GetValueAt(index);
                low = cvdLow.GetValueAt(index);
                close = cvdClose.GetValueAt(index);
                return true;
            }

            // Read the developing Volumetric bar without advancing confirmed divergence state.
            if (State != State.Realtime || volBars == null || index != Bars.Count - 1) return false;
            bool reset = index == 0 || (ResetDaily && Bars.IsFirstBarOfSessionByIndex(index));
            if (!reset && !cvdClose.IsValidDataPointAt(index - 1)) return false;
            open = reset ? 0 : cvdClose.GetValueAt(index - 1);
            var volume = volBars.Volumes[index];
            close = open + volume.BarDelta;
            high = Math.Max(Math.Max(open, close), open + volume.MaxSeenDelta);
            low = Math.Min(Math.Min(open, close), open + volume.MinSeenDelta);
            return true;
        }

        public override void OnCalculateMinMax()
        {
            MinValue = double.MaxValue;
            MaxValue = double.MinValue;

            if (Bars == null || ChartBars == null || cvdHigh == null || cvdLow == null || CurrentBar < 0)
                return;

            int maxIdx  = State == State.Realtime ? Bars.Count - 1 : Math.Min(CurrentBar, Bars.Count - 1);
            int fromIdx = Math.Max(0, ChartBars.FromIndex);
            int toIdx   = Math.Min(ChartBars.ToIndex, maxIdx);
            if (toIdx < fromIdx)
                return;

            for (int idx = fromIdx; idx <= toIdx; idx++)
            {
                if (!TryGetCvdCandle(idx, out _, out double h, out double l, out _)) continue;

                if (double.IsNaN(h) || double.IsNaN(l))
                    continue;

                if (h > MaxValue) MaxValue = h;
                if (l < MinValue) MinValue = l;
            }

            if (MinValue == double.MaxValue || MaxValue == double.MinValue)
            {
                MinValue = -100;
                MaxValue = 100;
                return;
            }

            double range = MaxValue - MinValue;
            double pad   = Math.Max(range * 0.24, 80.0);
            MinValue    -= pad;
            MaxValue    += pad;
        }

        protected override void OnRender(ChartControl chartControl, ChartScale chartScale)
        {
            if (Bars == null || chartControl == null || chartScale == null || ChartBars == null || CurrentBar < 0) return;
            if (cvdOpen == null || cvdHigh == null || cvdLow == null || cvdClose == null) return;

            int maxIdx  = State == State.Realtime ? Bars.Count - 1 : Math.Min(CurrentBar, Bars.Count - 1);
            int fromIdx = Math.Max(0, ChartBars.FromIndex);
            int toIdx   = Math.Min(ChartBars.ToIndex, maxIdx);
            if (toIdx < fromIdx) return;

            System.Windows.Media.Color bullWpf = (BullCandleBrush as SolidColorBrush)?.Color ?? Colors.LimeGreen;
            System.Windows.Media.Color bearWpf = (BearCandleBrush as SolidColorBrush)?.Color ?? Colors.Crimson;
            System.Windows.Media.Color wickWpf = (WickBrush as SolidColorBrush)?.Color ?? Colors.Silver;

            var bullDx = new SharpDX.Color(bullWpf.R, bullWpf.G, bullWpf.B, bullWpf.A);
            var bearDx = new SharpDX.Color(bearWpf.R, bearWpf.G, bearWpf.B, bearWpf.A);
            var wickDx = new SharpDX.Color(wickWpf.R, wickWpf.G, wickWpf.B, wickWpf.A);
            var zeroDx = new SharpDX.Color((byte)140, (byte)140, (byte)140, (byte)110);

            float halfWidth;
            if (toIdx > fromIdx)
            {
                float spacing = Math.Abs(chartControl.GetXByBarIndex(ChartBars, toIdx) - chartControl.GetXByBarIndex(ChartBars, fromIdx)) / (toIdx - fromIdx);
                halfWidth = Math.Max(2f, Math.Min(spacing * 0.34f, 11f));
            }
            else
            {
                halfWidth = Math.Max(2f, (float)chartControl.BarWidth);
            }

            var panelClip = new RectangleF(ChartPanel.X, ChartPanel.Y, ChartPanel.W, ChartPanel.H);
            RenderTarget.PushAxisAlignedClip(panelClip, AntialiasMode.PerPrimitive);

            try
            {
                using (var bullBrush = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, bullDx))
                using (var bearBrush = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, bearDx))
                using (var wickBrush = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, wickDx))
                using (var zeroBrush = new SharpDX.Direct2D1.SolidColorBrush(RenderTarget, zeroDx))
                {
                    if (ShowZeroLine)
                    {
                        float yZero = chartScale.GetYByValue(0);
                        if (yZero >= ChartPanel.Y && yZero <= ChartPanel.Y + ChartPanel.H)
                        {
                            RenderTarget.DrawLine(
                                new Vector2(ChartPanel.X, yZero),
                                new Vector2(ChartPanel.X + ChartPanel.W, yZero),
                                zeroBrush, 1f);
                        }
                    }

                    for (int idx = fromIdx; idx <= toIdx; idx++)
                    {
                        if (!TryGetCvdCandle(idx, out double o, out double h, out double l, out double c)) continue;

                        float x      = chartControl.GetXByBarIndex(ChartBars, idx);
                        float yOpen  = chartScale.GetYByValue(o);
                        float yHigh  = chartScale.GetYByValue(h);
                        float yLow   = chartScale.GetYByValue(l);
                        float yClose = chartScale.GetYByValue(c);

                        bool isBull = c >= o;
                        var bodyBrush = isBull ? bullBrush : bearBrush;

                        RenderTarget.DrawLine(new Vector2(x, yHigh), new Vector2(x, yLow), wickBrush, 1f);

                        float bodyTop    = Math.Min(yOpen, yClose);
                        float bodyHeight = Math.Max(1.5f, Math.Abs(yClose - yOpen));
                        var rect = new RectangleF(x - halfWidth, bodyTop, halfWidth * 2f, bodyHeight);
                        RenderTarget.FillRectangle(rect, bodyBrush);
                    }
                }
            }
            finally
            {
                RenderTarget.PopAxisAlignedClip();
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
		private CVDDivergencePro[] cacheCVDDivergencePro;
		public CVDDivergencePro CVDDivergencePro(bool resetDaily, bool showZeroLine, int swingStrength, int maxNearbyLookback, int macroStrength, int maxMacroLookback, bool enableClassicDiv, bool enableAbsorptionDiv, int minCvdDiff, int strongCvdDiff, int classicEqualTicks, int absorptionToleranceTicks, int maxAbsorptionStallTicks, int exhaustionPrintMax, bool requireCleanLine, int macroSweepOvershootTicks, int minDisplayTier, int maxWaveMergeBars, Brush bullCandleBrush, Brush bearCandleBrush, Brush wickBrush, bool showPriceDots, int priceDotOffsetTicks, bool showMacroOnDual, bool showLabels, bool enableAlerts)
		{
			return CVDDivergencePro(Input, resetDaily, showZeroLine, swingStrength, maxNearbyLookback, macroStrength, maxMacroLookback, enableClassicDiv, enableAbsorptionDiv, minCvdDiff, strongCvdDiff, classicEqualTicks, absorptionToleranceTicks, maxAbsorptionStallTicks, exhaustionPrintMax, requireCleanLine, macroSweepOvershootTicks, minDisplayTier, maxWaveMergeBars, bullCandleBrush, bearCandleBrush, wickBrush, showPriceDots, priceDotOffsetTicks, showMacroOnDual, showLabels, enableAlerts);
		}

		public CVDDivergencePro CVDDivergencePro(ISeries<double> input, bool resetDaily, bool showZeroLine, int swingStrength, int maxNearbyLookback, int macroStrength, int maxMacroLookback, bool enableClassicDiv, bool enableAbsorptionDiv, int minCvdDiff, int strongCvdDiff, int classicEqualTicks, int absorptionToleranceTicks, int maxAbsorptionStallTicks, int exhaustionPrintMax, bool requireCleanLine, int macroSweepOvershootTicks, int minDisplayTier, int maxWaveMergeBars, Brush bullCandleBrush, Brush bearCandleBrush, Brush wickBrush, bool showPriceDots, int priceDotOffsetTicks, bool showMacroOnDual, bool showLabels, bool enableAlerts)
		{
			if (cacheCVDDivergencePro != null)
				for (int idx = 0; idx < cacheCVDDivergencePro.Length; idx++)
					if (cacheCVDDivergencePro[idx] != null && cacheCVDDivergencePro[idx].ResetDaily == resetDaily && cacheCVDDivergencePro[idx].ShowZeroLine == showZeroLine && cacheCVDDivergencePro[idx].SwingStrength == swingStrength && cacheCVDDivergencePro[idx].MaxNearbyLookback == maxNearbyLookback && cacheCVDDivergencePro[idx].MacroStrength == macroStrength && cacheCVDDivergencePro[idx].MaxMacroLookback == maxMacroLookback && cacheCVDDivergencePro[idx].EnableClassicDiv == enableClassicDiv && cacheCVDDivergencePro[idx].EnableAbsorptionDiv == enableAbsorptionDiv && cacheCVDDivergencePro[idx].MinCvdDiff == minCvdDiff && cacheCVDDivergencePro[idx].StrongCvdDiff == strongCvdDiff && cacheCVDDivergencePro[idx].ClassicEqualTicks == classicEqualTicks && cacheCVDDivergencePro[idx].AbsorptionToleranceTicks == absorptionToleranceTicks && cacheCVDDivergencePro[idx].MaxAbsorptionStallTicks == maxAbsorptionStallTicks && cacheCVDDivergencePro[idx].ExhaustionPrintMax == exhaustionPrintMax && cacheCVDDivergencePro[idx].RequireCleanLine == requireCleanLine && cacheCVDDivergencePro[idx].MacroSweepOvershootTicks == macroSweepOvershootTicks && cacheCVDDivergencePro[idx].MinDisplayTier == minDisplayTier && cacheCVDDivergencePro[idx].MaxWaveMergeBars == maxWaveMergeBars && cacheCVDDivergencePro[idx].BullCandleBrush == bullCandleBrush && cacheCVDDivergencePro[idx].BearCandleBrush == bearCandleBrush && cacheCVDDivergencePro[idx].WickBrush == wickBrush && cacheCVDDivergencePro[idx].ShowPriceDots == showPriceDots && cacheCVDDivergencePro[idx].PriceDotOffsetTicks == priceDotOffsetTicks && cacheCVDDivergencePro[idx].ShowMacroOnDual == showMacroOnDual && cacheCVDDivergencePro[idx].ShowLabels == showLabels && cacheCVDDivergencePro[idx].EnableAlerts == enableAlerts && cacheCVDDivergencePro[idx].EqualsInput(input))
						return cacheCVDDivergencePro[idx];
			return CacheIndicator<CVDDivergencePro>(new CVDDivergencePro(){ ResetDaily = resetDaily, ShowZeroLine = showZeroLine, SwingStrength = swingStrength, MaxNearbyLookback = maxNearbyLookback, MacroStrength = macroStrength, MaxMacroLookback = maxMacroLookback, EnableClassicDiv = enableClassicDiv, EnableAbsorptionDiv = enableAbsorptionDiv, MinCvdDiff = minCvdDiff, StrongCvdDiff = strongCvdDiff, ClassicEqualTicks = classicEqualTicks, AbsorptionToleranceTicks = absorptionToleranceTicks, MaxAbsorptionStallTicks = maxAbsorptionStallTicks, ExhaustionPrintMax = exhaustionPrintMax, RequireCleanLine = requireCleanLine, MacroSweepOvershootTicks = macroSweepOvershootTicks, MinDisplayTier = minDisplayTier, MaxWaveMergeBars = maxWaveMergeBars, BullCandleBrush = bullCandleBrush, BearCandleBrush = bearCandleBrush, WickBrush = wickBrush, ShowPriceDots = showPriceDots, PriceDotOffsetTicks = priceDotOffsetTicks, ShowMacroOnDual = showMacroOnDual, ShowLabels = showLabels, EnableAlerts = enableAlerts }, input, ref cacheCVDDivergencePro);
		}
	}
}

namespace NinjaTrader.NinjaScript.MarketAnalyzerColumns
{
	public partial class MarketAnalyzerColumn : MarketAnalyzerColumnBase
	{
		public Indicators.CVDDivergencePro CVDDivergencePro(bool resetDaily, bool showZeroLine, int swingStrength, int maxNearbyLookback, int macroStrength, int maxMacroLookback, bool enableClassicDiv, bool enableAbsorptionDiv, int minCvdDiff, int strongCvdDiff, int classicEqualTicks, int absorptionToleranceTicks, int maxAbsorptionStallTicks, int exhaustionPrintMax, bool requireCleanLine, int macroSweepOvershootTicks, int minDisplayTier, int maxWaveMergeBars, Brush bullCandleBrush, Brush bearCandleBrush, Brush wickBrush, bool showPriceDots, int priceDotOffsetTicks, bool showMacroOnDual, bool showLabels, bool enableAlerts)
		{
			return indicator.CVDDivergencePro(Input, resetDaily, showZeroLine, swingStrength, maxNearbyLookback, macroStrength, maxMacroLookback, enableClassicDiv, enableAbsorptionDiv, minCvdDiff, strongCvdDiff, classicEqualTicks, absorptionToleranceTicks, maxAbsorptionStallTicks, exhaustionPrintMax, requireCleanLine, macroSweepOvershootTicks, minDisplayTier, maxWaveMergeBars, bullCandleBrush, bearCandleBrush, wickBrush, showPriceDots, priceDotOffsetTicks, showMacroOnDual, showLabels, enableAlerts);
		}

		public Indicators.CVDDivergencePro CVDDivergencePro(ISeries<double> input , bool resetDaily, bool showZeroLine, int swingStrength, int maxNearbyLookback, int macroStrength, int maxMacroLookback, bool enableClassicDiv, bool enableAbsorptionDiv, int minCvdDiff, int strongCvdDiff, int classicEqualTicks, int absorptionToleranceTicks, int maxAbsorptionStallTicks, int exhaustionPrintMax, bool requireCleanLine, int macroSweepOvershootTicks, int minDisplayTier, int maxWaveMergeBars, Brush bullCandleBrush, Brush bearCandleBrush, Brush wickBrush, bool showPriceDots, int priceDotOffsetTicks, bool showMacroOnDual, bool showLabels, bool enableAlerts)
		{
			return indicator.CVDDivergencePro(input, resetDaily, showZeroLine, swingStrength, maxNearbyLookback, macroStrength, maxMacroLookback, enableClassicDiv, enableAbsorptionDiv, minCvdDiff, strongCvdDiff, classicEqualTicks, absorptionToleranceTicks, maxAbsorptionStallTicks, exhaustionPrintMax, requireCleanLine, macroSweepOvershootTicks, minDisplayTier, maxWaveMergeBars, bullCandleBrush, bearCandleBrush, wickBrush, showPriceDots, priceDotOffsetTicks, showMacroOnDual, showLabels, enableAlerts);
		}
	}
}

namespace NinjaTrader.NinjaScript.Strategies
{
	public partial class Strategy : NinjaTrader.Gui.NinjaScript.StrategyRenderBase
	{
		public Indicators.CVDDivergencePro CVDDivergencePro(bool resetDaily, bool showZeroLine, int swingStrength, int maxNearbyLookback, int macroStrength, int maxMacroLookback, bool enableClassicDiv, bool enableAbsorptionDiv, int minCvdDiff, int strongCvdDiff, int classicEqualTicks, int absorptionToleranceTicks, int maxAbsorptionStallTicks, int exhaustionPrintMax, bool requireCleanLine, int macroSweepOvershootTicks, int minDisplayTier, int maxWaveMergeBars, Brush bullCandleBrush, Brush bearCandleBrush, Brush wickBrush, bool showPriceDots, int priceDotOffsetTicks, bool showMacroOnDual, bool showLabels, bool enableAlerts)
		{
			return indicator.CVDDivergencePro(Input, resetDaily, showZeroLine, swingStrength, maxNearbyLookback, macroStrength, maxMacroLookback, enableClassicDiv, enableAbsorptionDiv, minCvdDiff, strongCvdDiff, classicEqualTicks, absorptionToleranceTicks, maxAbsorptionStallTicks, exhaustionPrintMax, requireCleanLine, macroSweepOvershootTicks, minDisplayTier, maxWaveMergeBars, bullCandleBrush, bearCandleBrush, wickBrush, showPriceDots, priceDotOffsetTicks, showMacroOnDual, showLabels, enableAlerts);
		}

		public Indicators.CVDDivergencePro CVDDivergencePro(ISeries<double> input , bool resetDaily, bool showZeroLine, int swingStrength, int maxNearbyLookback, int macroStrength, int maxMacroLookback, bool enableClassicDiv, bool enableAbsorptionDiv, int minCvdDiff, int strongCvdDiff, int classicEqualTicks, int absorptionToleranceTicks, int maxAbsorptionStallTicks, int exhaustionPrintMax, bool requireCleanLine, int macroSweepOvershootTicks, int minDisplayTier, int maxWaveMergeBars, Brush bullCandleBrush, Brush bearCandleBrush, Brush wickBrush, bool showPriceDots, int priceDotOffsetTicks, bool showMacroOnDual, bool showLabels, bool enableAlerts)
		{
			return indicator.CVDDivergencePro(input, resetDaily, showZeroLine, swingStrength, maxNearbyLookback, macroStrength, maxMacroLookback, enableClassicDiv, enableAbsorptionDiv, minCvdDiff, strongCvdDiff, classicEqualTicks, absorptionToleranceTicks, maxAbsorptionStallTicks, exhaustionPrintMax, requireCleanLine, macroSweepOvershootTicks, minDisplayTier, maxWaveMergeBars, bullCandleBrush, bearCandleBrush, wickBrush, showPriceDots, priceDotOffsetTicks, showMacroOnDual, showLabels, enableAlerts);
		}
	}
}

#endregion
