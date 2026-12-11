using System;
using System.Collections;
using System.Collections.Generic;
using System.ComponentModel;
using System.ComponentModel.DataAnnotations;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Windows.Media;
using NinjaTrader.Cbi;
using NinjaTrader.Data;
using NinjaTrader.Gui.Chart;
using NinjaTrader.NinjaScript;
using NinjaTrader.NinjaScript.BarsTypes;
using NinjaTrader.NinjaScript.DrawingTools;
using NinjaTrader.NinjaScript.Indicators;
using SharpDX.Direct2D1;
using Brush = System.Windows.Media.Brush;

namespace BrainStandaloneHost
{
    internal sealed class InputBarsFile
    {
        public string date { get; set; }
        public string[] columns { get; set; }
        public JsonElement[][] rows { get; set; }
    }

    internal static class Program
    {
        private static readonly TimeZoneInfo CairoZone = TimeZoneInfo.FindSystemTimeZoneById("Egypt Standard Time");
        private static readonly TimeZoneInfo NyZone = TimeZoneInfo.FindSystemTimeZoneById("Eastern Standard Time");

        private static DateTime ToChartTime(long epochMs)
        {
            var utc = DateTimeOffset.FromUnixTimeMilliseconds(epochMs).UtcDateTime;
            return DateTime.SpecifyKind(TimeZoneInfo.ConvertTimeFromUtc(utc, CairoZone), DateTimeKind.Unspecified);
        }

        private static DateTime SessionKeyNy(DateTime chartTime)
        {
            var ny = TimeZoneInfo.ConvertTime(DateTime.SpecifyKind(chartTime, DateTimeKind.Unspecified), CairoZone, NyZone);
            DateTime sd = ny.TimeOfDay >= TimeSpan.FromHours(18) ? ny.Date.AddDays(1) : ny.Date;
            if (sd.DayOfWeek == DayOfWeek.Saturday) sd = sd.AddDays(2);
            else if (sd.DayOfWeek == DayOfWeek.Sunday) sd = sd.AddDays(1);
            return sd;
        }

        private static Dictionary<string, string> ReadSettingsCsv(string path)
        {
            var map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            if (string.IsNullOrEmpty(path) || !File.Exists(path)) return map;
            foreach (var raw in File.ReadAllLines(path))
            {
                var line = raw.Trim();
                if (string.IsNullOrEmpty(line) || line.StartsWith("Setting,", StringComparison.OrdinalIgnoreCase)) continue;
                var parts = ParseCsvLine(line);
                if (parts.Count >= 2 && !string.IsNullOrEmpty(parts[0]))
                    map[parts[0]] = parts[1];
            }
            return map;
        }

        private static List<string> ParseCsvLine(string line)
        {
            var res = new List<string>();
            bool inQ = false;
            var cur = new System.Text.StringBuilder();
            for (int i = 0; i < line.Length; i++)
            {
                char c = line[i];
                if (inQ)
                {
                    if (c == '"' && i + 1 < line.Length && line[i + 1] == '"') { cur.Append('"'); i++; }
                    else if (c == '"') inQ = false;
                    else cur.Append(c);
                }
                else
                {
                    if (c == '"') inQ = true;
                    else if (c == ',') { res.Add(cur.ToString()); cur.Clear(); }
                    else cur.Append(c);
                }
            }
            res.Add(cur.ToString());
            return res;
        }

        private static void ApplySettings(object brain, Dictionary<string, string> settings)
        {
            if (brain == null || settings == null || settings.Count == 0) return;
            var props = TypeDescriptor.GetProperties(brain);
            foreach (PropertyDescriptor pd in props)
            {
                string val = null;
                if (settings.TryGetValue(pd.Name, out var byName)) val = byName;
                else if (!string.IsNullOrEmpty(pd.DisplayName) && settings.TryGetValue(pd.DisplayName, out var byDisp)) val = byDisp;
                if (val == null || pd.IsReadOnly) continue;

                try
                {
                    Type t = pd.PropertyType;
                    if (t == typeof(bool)) pd.SetValue(brain, bool.Parse(val));
                    else if (t == typeof(int)) pd.SetValue(brain, int.Parse(val, CultureInfo.InvariantCulture));
                    else if (t == typeof(long)) pd.SetValue(brain, long.Parse(val, CultureInfo.InvariantCulture));
                    else if (t == typeof(double)) pd.SetValue(brain, double.Parse(val, CultureInfo.InvariantCulture));
                    else if (t == typeof(string)) pd.SetValue(brain, val);
                    else if (t.IsEnum) pd.SetValue(brain, Enum.Parse(t, val, ignoreCase: true));
                    else if (typeof(Brush).IsAssignableFrom(t)) pd.SetValue(brain, Serialize.StringToBrush(val));
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine($"Warning: could not apply setting {pd.Name}={val}: {ex.Message}");
                }
            }
        }

        private sealed class WorkerRequest
        {
            public int id { get; set; }
            public string cmd { get; set; }
            public string sessionDate { get; set; }
            public string[] barFiles { get; set; }
            public string realtimeFrom { get; set; }
            public Dictionary<string, string> settings { get; set; }
            public Dictionary<string, string> cvdSettings { get; set; }
            public string settingsPath { get; set; }
            public string outPath { get; set; }
            public string auditDir { get; set; }
            public string renderMode { get; set; }
            public bool compact { get; set; } = true;
            public bool fast { get; set; } = true;
            public JsonElement? newBars { get; set; }
        }

        private sealed class LiveEngineSession : IDisposable
        {
            public OrderFlowContextBrain Brain;
            public CVDDivergencePro Cvd;
            public Bars BarsObj;
            public VolumetricBarsType VolType;
            public List<double> Opens, Highs, Lows, Closes, Vols;
            public List<DateTime> Times;
            public DateTime PrevSessionNy = DateTime.MinValue;
            public int BarCount;
            public int LastMarkerCount;
            public bool InRealtime;
            public string StopProfileSession;
            public readonly Dictionary<long, long> PrevStopBuy = new Dictionary<long, long>();
            public readonly Dictionary<long, long> PrevStopSell = new Dictionary<long, long>();
            public string AuditDir;
            public bool TempAudit;
            public Action<ChartControl, ContextBrainAgreementProposal> OnProposed;
            public List<object> Proposals;

            public void Dispose()
            {
                if (OnProposed != null) ContextBrainAgreementFeed.Proposed -= OnProposed;
                try { Brain?.SetHostState(State.Terminated); } catch { }
                try { Cvd?.SetHostState(State.Terminated); } catch { }
                Draw.ClearOwner(Brain);
                Draw.ClearOwner(Cvd);
                if (TempAudit && !string.IsNullOrEmpty(AuditDir))
                {
                    try { Directory.Delete(AuditDir, true); } catch { }
                }
            }
        }

        private static LiveEngineSession _liveSession;

        private sealed class CachedBarRow
        {
            public string sessionDate;
            public long epochMs;
            public DateTime chartTime;
            public double o, h, l, c;
            public long vol, delta, trades;
            public long[][] fp;
            public long maxDelta, minDelta, firstSeq, lastSeq;
            public int tickCount;
        }

        private static readonly Dictionary<(Type, string), FieldInfo> _fieldCache = new Dictionary<(Type, string), FieldInfo>();
        private static readonly Dictionary<(Type, string), MemberInfo> _memberCache = new Dictionary<(Type, string), MemberInfo>();
        private static readonly Dictionary<string, (DateTime mtime, List<CachedBarRow> bars)> _barFileCache = new Dictionary<string, (DateTime, List<CachedBarRow>)>(StringComparer.OrdinalIgnoreCase);

        private static T GetField<T>(object obj, string name)
        {
            if (obj == null) return default;
            var key = (obj.GetType(), name);
            if (!_fieldCache.TryGetValue(key, out var f))
            {
                f = key.Item1.GetField(name, BindingFlags.Instance | BindingFlags.NonPublic | BindingFlags.Public);
                _fieldCache[key] = f;
            }
            return f == null ? default : (T)f.GetValue(obj);
        }

        private static List<object> ExtractSchemaProperties(object instance, Type type)
        {
            var list = new List<object>();
            var props = type.GetProperties(BindingFlags.Instance | BindingFlags.Public);
            foreach (var p in props)
            {
                if (!p.CanRead || !p.CanWrite) continue;
                var disp = p.GetCustomAttribute<DisplayAttribute>();
                var nsProp = p.GetCustomAttribute<NinjaScriptPropertyAttribute>();
                if (disp == null && nsProp == null) continue;
                var browsable = p.GetCustomAttribute<BrowsableAttribute>();
                if (browsable != null && !browsable.Browsable) continue;

                Type t = p.PropertyType;
                string kind;
                string[] enumValues = null;
                if (t == typeof(bool)) kind = "bool";
                else if (t == typeof(int) || t == typeof(long)) kind = "int";
                else if (t == typeof(double) || t == typeof(float)) kind = "double";
                else if (t == typeof(string)) kind = "string";
                else if (t.IsEnum) { kind = "enum"; enumValues = Enum.GetNames(t); }
                else if (typeof(Brush).IsAssignableFrom(t)) kind = "brush";
                else continue;

                object rawVal = null;
                try { rawVal = p.GetValue(instance); } catch { }
                object val;
                if (kind == "brush")
                {
                    if (rawVal is System.Windows.Media.SolidColorBrush scb)
                        val = $"#{scb.Color.R:X2}{scb.Color.G:X2}{scb.Color.B:X2}";
                    else
                        val = rawVal != null ? Serialize.BrushToString((Brush)rawVal) : "#FFFFFF";
                }
                else if (kind == "enum") val = rawVal?.ToString() ?? (enumValues?.Length > 0 ? enumValues[0] : "");
                else val = rawVal;

                var range = p.GetCustomAttribute<RangeAttribute>();
                list.Add(new
                {
                    name = p.Name,
                    displayName = disp?.Name ?? p.Name,
                    groupName = string.IsNullOrWhiteSpace(disp?.GroupName) ? "Parameters" : disp.GroupName,
                    order = disp?.GetOrder() ?? 999,
                    description = disp?.Description ?? "",
                    type = kind,
                    value = val,
                    enumValues,
                    min = range?.Minimum,
                    max = range?.Maximum
                });
            }

            return list.OrderBy(x => (string)x.GetType().GetProperty("groupName").GetValue(x))
                .ThenBy(x => (int)x.GetType().GetProperty("order").GetValue(x))
                .ThenBy(x => (string)x.GetType().GetProperty("displayName").GetValue(x))
                .ToList();
        }

        private static int DumpSchema(string settingsPath, string outPath)
        {
            var brain = new OrderFlowContextBrain();
            var settings = ReadSettingsCsv(settingsPath);
            if (settings.Count > 0) ApplySettings(brain, settings);
            var ordered = ExtractSchemaProperties(brain, typeof(OrderFlowContextBrain));

            var cvd = new CVDDivergencePro();
            cvd.SetHostState(State.SetDefaults);
            var cvdOrdered = ExtractSchemaProperties(cvd, typeof(CVDDivergencePro));

            var json = JsonSerializer.Serialize(new
            {
                indicator = "OrderFlowContextBrain",
                count = ordered.Count,
                properties = ordered,
                cvdCount = cvdOrdered.Count,
                cvdProperties = cvdOrdered
            }, new JsonSerializerOptions { WriteIndented = false });
            if (!string.IsNullOrEmpty(outPath)) File.WriteAllText(outPath, json);
            else Console.WriteLine(json);
            return 0;
        }

        private static object GetMemberValue(object obj, string name)
        {
            if (obj == null) return null;
            var key = (obj.GetType(), name);
            if (!_memberCache.TryGetValue(key, out var m))
            {
                m = (MemberInfo)key.Item1.GetField(name, BindingFlags.Instance | BindingFlags.NonPublic | BindingFlags.Public)
                    ?? key.Item1.GetProperty(name, BindingFlags.Instance | BindingFlags.NonPublic | BindingFlags.Public);
                _memberCache[key] = m;
            }
            if (m is FieldInfo f) return f.GetValue(obj);
            if (m is PropertyInfo p) return p.GetValue(obj);
            return null;
        }

        private static List<CachedBarRow> LoadBarsFileCached(string bf)
        {
            string full = Path.GetFullPath(bf);
            DateTime mtime = File.GetLastWriteTimeUtc(full);
            if (_barFileCache.TryGetValue(full, out var entry) && entry.mtime == mtime)
                return entry.bars;

            var list = new List<CachedBarRow>();
            var doc = JsonSerializer.Deserialize<InputBarsFile>(File.ReadAllText(full));
            if (doc?.rows != null)
            {
                foreach (var row in doc.rows)
                {
                    long ms = row[0].GetInt64();
                    double o = row[1].GetDouble();
                    double h = row[2].GetDouble();
                    double l = row[3].GetDouble();
                    double c = row[4].GetDouble();
                    long v = row[5].GetInt64();
                    long d = row[6].GetInt64();
                    long tr = row[7].GetInt64();
                    var fpArr = row[8];
                    int fpLen = fpArr.GetArrayLength();
                    var fp = new long[fpLen][];
                    for (int k = 0; k < fpLen; k++)
                    {
                        var item = fpArr[k];
                        fp[k] = new[] { item[0].GetInt64(), item[1].GetInt64(), item[2].GetInt64(), item[3].GetInt64() };
                    }
                    long maxD = row.Length > 9 ? row[9].GetInt64() : Math.Max(0, d);
                    long minD = row.Length > 10 ? row[10].GetInt64() : Math.Min(0, d);
                    list.Add(new CachedBarRow
                    {
                        sessionDate = doc.date, epochMs = ms, chartTime = ToChartTime(ms),
                        o = o, h = h, l = l, c = c, vol = v, delta = d, trades = tr, fp = fp,
                        maxDelta = maxD, minDelta = minD, firstSeq = 0, lastSeq = 0, tickCount = (int)tr
                    });
                }
            }
            _barFileCache[full] = (mtime, list);
            return list;
        }

        [STAThread]
        public static int Main(string[] args)
        {
            var barFiles = new List<string>();
            string ticksLast = null;
            string ticksBid = null;
            string ticksAsk = null;
            string fromDate = null;
            string toDate = null;
            string settingsPath = null;
            string outPath = null;
            string auditDir = null;
            string realtimeFromDate = null;
            string renderMode = "last"; // none | last | signals | all
            string depthFile = null;
            bool compactOutput = false;
            bool dumpSchema = false;
            bool fastMode = false;
            bool workerMode = false;

            for (int i = 0; i < args.Length; i++)
            {
                switch (args[i])
                {
                    case "--bars": barFiles.Add(args[++i]); break;
                    case "--ticks-last": ticksLast = args[++i]; break;
                    case "--ticks-bid": ticksBid = args[++i]; break;
                    case "--ticks-ask": ticksAsk = args[++i]; break;
                    case "--from-date": fromDate = args[++i]; break;
                    case "--to-date": toDate = args[++i]; break;
                    case "--settings": settingsPath = args[++i]; break;
                    case "--out": outPath = args[++i]; break;
                    case "--audit-dir": auditDir = args[++i]; break;
                    case "--realtime-from": realtimeFromDate = args[++i]; break;
                    case "--render-mode": renderMode = args[++i]; break;
                    case "--depth": depthFile = args[++i]; break;
                    case "--compact": compactOutput = true; break;
                    case "--dump-schema": dumpSchema = true; break;
                    case "--fast": fastMode = true; break;
                    case "--worker": workerMode = true; break;
                }
            }

            if (dumpSchema)
            {
                return DumpSchema(settingsPath, outPath);
            }

            if (workerMode)
            {
                return RunWorkerLoop();
            }

            if (barFiles.Count == 0 && string.IsNullOrEmpty(ticksLast))
            {
                Console.Error.WriteLine("Usage: BrainStandaloneHost (--bars <bars.json> ... | --ticks-last <Last.txt> [--ticks-bid <Bid.txt> --ticks-ask <Ask.txt>] --from-date YYYY-MM-DD --to-date YYYY-MM-DD) [--settings <settings.csv>] [--realtime-from YYYY-MM-DD] [--audit-dir <dir>] [--render-mode none|last|signals|all] [--depth <.ofdepth>] [--fast] [--worker] [--out <out.json>]");
                return 1;
            }

            return RunEngine(barFiles, ticksLast, ticksBid, ticksAsk, fromDate, toDate, settingsPath, null, outPath, auditDir, realtimeFromDate, renderMode, depthFile, compactOutput, fastMode);
        }

        private static int RunWorkerLoop()
        {
            NinjaTrader.Core.Globals.GeneralOptions.TimeZoneInfo = CairoZone;
            string line;
            while ((line = Console.ReadLine()) != null)
            {
                line = line.Trim();
                if (line.Length == 0) continue;
                int reqId = 0;
                try
                {
                    var req = JsonSerializer.Deserialize<WorkerRequest>(line);
                    reqId = req?.id ?? 0;
                    var sw = System.Diagnostics.Stopwatch.StartNew();
                    if (string.Equals(req?.cmd, "liveInit", StringComparison.Ordinal))
                    {
                        var res = RunLiveInit(req);
                        sw.Stop();
                        Console.WriteLine(JsonSerializer.Serialize(new { id = reqId, ok = true, elapsedMs = sw.ElapsedMilliseconds, barCount = res }));
                        continue;
                    }
                    if (string.Equals(req?.cmd, "liveBars", StringComparison.Ordinal))
                    {
                        var deltaObj = RunLiveBars(req, out string err);
                        sw.Stop();
                        if (err != null)
                            Console.WriteLine(JsonSerializer.Serialize(new { id = reqId, ok = false, error = err }));
                        else
                            Console.WriteLine(JsonSerializer.Serialize(new { id = reqId, ok = true, elapsedMs = sw.ElapsedMilliseconds, barCount = _liveSession?.BarCount ?? 0, delta = deltaObj }));
                        continue;
                    }

                    long msLoad = 0, msLoop = 0, msJson = 0;
                    int rc = RunEngine(
                        req?.barFiles != null ? new List<string>(req.barFiles) : new List<string>(),
                        null, null, null, null, null,
                        req?.settingsPath, req?.settings, req?.cvdSettings, req?.outPath, req?.auditDir,
                        req?.realtimeFrom, req?.renderMode ?? "none", null,
                        req?.compact ?? true, req?.fast ?? true,
                        out msLoad, out msLoop, out msJson
                    );
                    sw.Stop();
                    Console.WriteLine(JsonSerializer.Serialize(new { id = reqId, ok = rc == 0, elapsedMs = sw.ElapsedMilliseconds, msLoad, msLoop, msJson }));
                }
                catch (Exception ex)
                {
                    Console.WriteLine(JsonSerializer.Serialize(new { id = reqId, ok = false, error = ex.Message }));
                }
            }
            return 0;
        }

        private static CachedBarRow ParseRowArray(JsonElement[] row, string sessionDate)
        {
            long ms = row[0].GetInt64();
            double o = row[1].GetDouble();
            double h = row[2].GetDouble();
            double l = row[3].GetDouble();
            double c = row[4].GetDouble();
            long v = row[5].GetInt64();
            long d = row[6].GetInt64();
            long tr = row[7].GetInt64();
            var fpArr = row[8];
            int fpLen = fpArr.GetArrayLength();
            var fp = new long[fpLen][];
            for (int k = 0; k < fpLen; k++)
            {
                var item = fpArr[k];
                fp[k] = new[] { item[0].GetInt64(), item[1].GetInt64(), item[2].GetInt64(), item[3].GetInt64() };
            }
            long maxD = row.Length > 9 ? row[9].GetInt64() : Math.Max(0, d);
            long minD = row.Length > 10 ? row[10].GetInt64() : Math.Min(0, d);
            return new CachedBarRow
            {
                sessionDate = sessionDate, epochMs = ms, chartTime = ToChartTime(ms),
                o = o, h = h, l = l, c = c, vol = v, delta = d, trades = tr, fp = fp,
                maxDelta = maxD, minDelta = minD, firstSeq = 0, lastSeq = 0, tickCount = (int)tr
            };
        }

        private static LiveEngineSession CreateHostSession(
            string settingsPath, Dictionary<string, string> settingsOverride, Dictionary<string, string> cvdSettingsOverride,
            string auditDir, bool fastMode, out ChartControl chartControl, out ChartScale chartScale,
            out ChartBars chartBars, out ChartPanel chartPanel, out RenderTarget renderTarget)
        {
            bool tempAudit = false;
            if (string.IsNullOrEmpty(auditDir))
            {
                auditDir = Path.Combine(Path.GetTempPath(), "BrainStandaloneAudit_" + Guid.NewGuid().ToString("N"));
                tempAudit = true;
            }
            Directory.CreateDirectory(auditDir);
            NinjaTrader.Core.Globals.UserDataDir = auditDir;
            NinjaTrader.Core.Globals.GeneralOptions.TimeZoneInfo = CairoZone;

            var opens = new List<double>();
            var highs = new List<double>();
            var lows = new List<double>();
            var closes = new List<double>();
            var vols = new List<double>();
            var times = new List<DateTime>();
            var volType = new VolumetricBarsType();
            var barsObj = new Bars();
            barsObj.BarsSeries.BarsType = volType;

            var instrument = new Instrument();
            var brain = new OrderFlowContextBrain();

            var openSeries = new ListSeries<double>(() => brain.CurrentBar, opens);
            var highSeries = new ListSeries<double>(() => brain.CurrentBar, highs);
            var lowSeries = new ListSeries<double>(() => brain.CurrentBar, lows);
            var closeSeries = new ListSeries<double>(() => brain.CurrentBar, closes);
            var volSeries = new ListSeries<double>(() => brain.CurrentBar, vols);
            var timeSeries = new ListSeries<DateTime>(() => brain.CurrentBar, times);

            brain.Instrument = instrument;
            brain.Bars = barsObj;
            brain.BarsPeriod = new BarsPeriod();
            brain.Input = closeSeries;
            brain.Open = openSeries;
            brain.High = highSeries;
            brain.Low = lowSeries;
            brain.Close = closeSeries;
            brain.Volume = volSeries;
            brain.Time = timeSeries;

            chartControl = new ChartControl { CanvasLeft = 12, CanvasRight = 1320, ActualWidth = 1400, ActualHeight = 650 };
            chartScale = new ChartScale { TopY = 16, BottomY = 564 };
            chartBars = new ChartBars();
            chartPanel = new ChartPanel { X = 0, Y = 0, W = 1320, H = 600 };
            renderTarget = new RenderTarget();
            brain.ChartControl = chartControl;
            brain.ChartBars = chartBars;
            brain.ChartPanel = chartPanel;
            brain.RenderTarget = renderTarget;

            Connection.PlaybackConnection = new Connection();

            brain.SetHostState(State.SetDefaults);
            var settingsMap = ReadSettingsCsv(settingsPath);
            if (settingsOverride != null)
            {
                foreach (var kv in settingsOverride)
                    settingsMap[kv.Key] = kv.Value;
            }
            ApplySettings(brain, settingsMap);
            brain.SaveReviewJournal = !fastMode;
            brain.CompactPlaybackReportOnly = fastMode;
            brain.FullRawMarketJournal = !fastMode;
            brain.KeepDepthStripHistory = false;

            brain.SetHostState(State.Configure);
            brain.SetHostState(State.DataLoaded);

            var cvd = new CVDDivergencePro();
            var cvdOpenSeries = new ListSeries<double>(() => cvd.CurrentBar, opens);
            var cvdHighSeries = new ListSeries<double>(() => cvd.CurrentBar, highs);
            var cvdLowSeries = new ListSeries<double>(() => cvd.CurrentBar, lows);
            var cvdCloseSeries = new ListSeries<double>(() => cvd.CurrentBar, closes);
            var cvdVolSeries = new ListSeries<double>(() => cvd.CurrentBar, vols);
            var cvdTimeSeries = new ListSeries<DateTime>(() => cvd.CurrentBar, times);
            cvd.Instrument = instrument;
            cvd.Bars = barsObj;
            cvd.BarsPeriod = new BarsPeriod();
            cvd.Input = cvdCloseSeries;
            cvd.Open = cvdOpenSeries;
            cvd.High = cvdHighSeries;
            cvd.Low = cvdLowSeries;
            cvd.Close = cvdCloseSeries;
            cvd.Volume = cvdVolSeries;
            cvd.Time = cvdTimeSeries;
            cvd.ChartControl = chartControl;
            cvd.ChartBars = chartBars;
            cvd.ChartPanel = chartPanel;
            cvd.RenderTarget = renderTarget;
            cvd.SetHostState(State.SetDefaults);
            if (cvdSettingsOverride != null) ApplySettings(cvd, cvdSettingsOverride);
            cvd.SetHostState(State.Configure);
            cvd.SetHostState(State.DataLoaded);
            Draw.ClearOwner(cvd);

            var proposals = new List<object>();
            Action<ChartControl, ContextBrainAgreementProposal> onProposed = (_, p) =>
            {
                proposals.Add(new
                {
                    barTime = p.BarTime.ToString("O"),
                    originTime = p.OriginTime.ToString("O"),
                    isDeferred = p.IsDeferred,
                    direction = p.Direction,
                    votes = p.Votes,
                    referencePrice = p.ReferencePrice,
                    stopPoints = p.MatchedStopPoints,
                    targetPoints = p.MatchedTargetPoints,
                    rule = p.Rule,
                    reasons = p.Reasons,
                    entryReasons = p.EntryReasons.ToString(),
                    entryContext = p.EntryContext
                });
            };
            ContextBrainAgreementFeed.Proposed += onProposed;

            return new LiveEngineSession
            {
                Brain = brain,
                Cvd = cvd,
                BarsObj = barsObj,
                VolType = volType,
                Opens = opens,
                Highs = highs,
                Lows = lows,
                Closes = closes,
                Vols = vols,
                Times = times,
                AuditDir = auditDir,
                TempAudit = tempAudit,
                OnProposed = onProposed,
                Proposals = proposals
            };
        }

        private static int RunLiveInit(WorkerRequest req)
        {
            _liveSession?.Dispose();
            _liveSession = null;

            var rawBars = new List<CachedBarRow>();
            if (req.barFiles != null)
            {
                foreach (var bf in req.barFiles)
                    rawBars.AddRange(LoadBarsFileCached(bf));
            }

            long realtimeFromMs = long.MinValue;
            if (!string.IsNullOrEmpty(req.realtimeFrom))
            {
                if (long.TryParse(req.realtimeFrom, out long msVal)) realtimeFromMs = msVal;
                else
                {
                    int idx = rawBars.FindIndex(b => b.sessionDate == req.realtimeFrom);
                    if (idx >= 0) realtimeFromMs = rawBars[idx].epochMs;
                }
            }

            var sess = CreateHostSession(req.settingsPath, req.settings, req.cvdSettings, req.auditDir, fastMode: true, out _, out _, out _, out _, out _);
            int historicalCount = rawBars.Count(b => b.epochMs < realtimeFromMs);
            sess.BarsObj.Count = historicalCount;

            var perBarRecords = new List<object>();
            int firstRetainedIdx = -1;
            for (int i = 0; i < rawBars.Count; i++)
            {
                var b = rawBars[i];
                if (!sess.InRealtime && b.epochMs >= realtimeFromMs)
                {
                    sess.InRealtime = true;
                    sess.Brain.SetHostState(State.Transition);
                    sess.Brain.SetHostState(State.Realtime);
                    sess.Cvd?.SetHostState(State.Transition);
                    sess.Cvd?.SetHostState(State.Realtime);
                    var deepEfforts = GetField<OrderFlowSniperEngine>(sess.Brain, "_deepEfforts");
                    if (deepEfforts != null)
                    {
                        deepEfforts.SetHostState(State.Transition);
                        deepEfforts.SetHostState(State.Realtime);
                    }
                }

                DateTime curSessionNy = SessionKeyNy(b.chartTime);
                sess.BarsObj.IsFirstBarOfSession = (i == 0) || (curSessionNy != sess.PrevSessionNy);
                sess.PrevSessionNy = curSessionNy;

                sess.Opens.Add(b.o);
                sess.Highs.Add(b.o);
                sess.Lows.Add(b.o);
                sess.Closes.Add(b.o);
                sess.Vols.Add(0);
                sess.Times.Add(b.chartTime);
                sess.VolType.Volumes.Add(new VolumetricBarVolumes(b.o, b.o, 0, 0, 0, 0, 0, 0.25, Array.Empty<long[]>()));

                if (sess.InRealtime)
                {
                    sess.BarsObj.Count = i + 1;
                    sess.Brain.SetFormingBar(i);
                    sess.Brain.InvokeOnMarketData(new MarketDataEventArgs
                    {
                        MarketDataType = MarketDataType.Last,
                        Price = b.c,
                        Volume = Math.Max(1, b.vol),
                        Time = b.chartTime
                    });
                }

                sess.Opens[i] = b.o;
                sess.Highs[i] = b.h;
                sess.Lows[i] = b.l;
                sess.Closes[i] = b.c;
                sess.Vols[i] = b.vol;
                sess.VolType.Volumes[i] = new VolumetricBarVolumes(b.l, b.h, b.vol, b.trades, b.delta, b.maxDelta, b.minDelta, 0.25, b.fp);

                sess.Brain.Update(i, 0);
                sess.Cvd?.Update(i, 0);

                if (b.sessionDate != sess.StopProfileSession)
                {
                    sess.StopProfileSession = b.sessionDate;
                    sess.PrevStopBuy.Clear();
                    sess.PrevStopSell.Clear();
                }
                var stopChanges = b.epochMs >= realtimeFromMs
                    ? CaptureStopProfileDelta(
                        GetField<Dictionary<long, long>>(sess.Brain, "_stopProfileBuy"),
                        GetField<Dictionary<long, long>>(sess.Brain, "_stopProfileSell"),
                        sess.PrevStopBuy, sess.PrevStopSell)
                    : null;

                if (b.epochMs >= realtimeFromMs)
                {
                    if (firstRetainedIdx < 0) firstRetainedIdx = i;
                    bool includeRich = i >= rawBars.Count - 80;
                    perBarRecords.Add(BuildBarRecord(sess.Brain, b, i, fastMode: true, stopChanges, bands: null, includeRich: includeRich));
                }
            }

            if (!sess.InRealtime)
            {
                sess.InRealtime = true;
                sess.Brain.SetHostState(State.Transition);
                sess.Brain.SetHostState(State.Realtime);
                sess.Cvd?.SetHostState(State.Transition);
                sess.Cvd?.SetHostState(State.Realtime);
                var deepEfforts = GetField<OrderFlowSniperEngine>(sess.Brain, "_deepEfforts");
                if (deepEfforts != null)
                {
                    deepEfforts.SetHostState(State.Transition);
                    deepEfforts.SetHostState(State.Realtime);
                }
            }

            sess.BarCount = rawBars.Count;
            var markersOut = ExtractMarkers(sess.Brain);
            sess.LastMarkerCount = markersOut.Count;
            _liveSession = sess;

            int cvdFrom = firstRetainedIdx >= 0 ? firstRetainedIdx : rawBars.Count;
            var result = new
            {
                totalBars = rawBars.Count,
                historicalBars = historicalCount,
                realtimeBars = rawBars.Count - historicalCount,
                markers = markersOut,
                zones = ExtractZones(sess.Brain),
                hvn = ExtractHvn(sess.Brain),
                profiles = ExtractProfiles(sess.Brain),
                mtfProfiles = ExtractMtfProfiles(sess.Brain),
                mtfVpocs = ExtractMtfVpocs(sess.Brain),
                cvdCandles = ExtractCvdCandles(sess.Cvd, cvdFrom, rawBars.Count),
                cvdDraws = ExtractCvdDraws(sess.Cvd),
                bars = perBarRecords
            };

            if (!string.IsNullOrEmpty(req.outPath))
            {
                var dir = Path.GetDirectoryName(Path.GetFullPath(req.outPath));
                if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
                using var outFs = File.Create(req.outPath);
                JsonSerializer.Serialize(outFs, result);
            }

            return sess.BarCount;
        }

        private static object RunLiveBars(WorkerRequest req, out string error)
        {
            error = null;
            var sess = _liveSession;
            if (sess == null)
            {
                error = "NO_LIVE_SESSION";
                return null;
            }
            if (req.newBars == null || req.newBars.Value.ValueKind != JsonValueKind.Array)
            {
                return new
                {
                    bars = Array.Empty<object>(),
                    newMarkers = Array.Empty<object>(),
                    zones = ExtractZones(sess.Brain),
                    hvn = ExtractHvn(sess.Brain),
                    profiles = ExtractProfiles(sess.Brain),
                    mtfProfiles = ExtractMtfProfiles(sess.Brain),
                    mtfVpocs = ExtractMtfVpocs(sess.Brain)
                };
            }

            string sd = req.sessionDate ?? sess.StopProfileSession ?? DateTime.UtcNow.ToString("yyyy-MM-dd");
            int startBar = sess.BarCount;
            var newBarRecords = new List<object>();

            foreach (var rowEl in req.newBars.Value.EnumerateArray())
            {
                int len = rowEl.GetArrayLength();
                var cells = new JsonElement[len];
                for (int k = 0; k < len; k++) cells[k] = rowEl[k];
                var b = ParseRowArray(cells, sd);

                int i = sess.BarCount;
                DateTime curSessionNy = SessionKeyNy(b.chartTime);
                sess.BarsObj.IsFirstBarOfSession = (i == 0) || (curSessionNy != sess.PrevSessionNy);
                sess.PrevSessionNy = curSessionNy;

                sess.Opens.Add(b.o);
                sess.Highs.Add(b.o);
                sess.Lows.Add(b.o);
                sess.Closes.Add(b.o);
                sess.Vols.Add(0);
                sess.Times.Add(b.chartTime);
                sess.VolType.Volumes.Add(new VolumetricBarVolumes(b.o, b.o, 0, 0, 0, 0, 0, 0.25, Array.Empty<long[]>()));
                sess.BarsObj.Count = i + 1;

                sess.Brain.SetFormingBar(i);
                sess.Brain.InvokeOnMarketData(new MarketDataEventArgs
                {
                    MarketDataType = MarketDataType.Last,
                    Price = b.c,
                    Volume = Math.Max(1, b.vol),
                    Time = b.chartTime
                });

                sess.Opens[i] = b.o;
                sess.Highs[i] = b.h;
                sess.Lows[i] = b.l;
                sess.Closes[i] = b.c;
                sess.Vols[i] = b.vol;
                sess.VolType.Volumes[i] = new VolumetricBarVolumes(b.l, b.h, b.vol, b.trades, b.delta, b.maxDelta, b.minDelta, 0.25, b.fp);

                sess.Brain.Update(i, 0);
                sess.Cvd?.Update(i, 0);
                sess.BarCount = i + 1;

                if (b.sessionDate != sess.StopProfileSession)
                {
                    sess.StopProfileSession = b.sessionDate;
                    sess.PrevStopBuy.Clear();
                    sess.PrevStopSell.Clear();
                }
                var stopChanges = CaptureStopProfileDelta(
                    GetField<Dictionary<long, long>>(sess.Brain, "_stopProfileBuy"),
                    GetField<Dictionary<long, long>>(sess.Brain, "_stopProfileSell"),
                    sess.PrevStopBuy, sess.PrevStopSell);

                newBarRecords.Add(BuildBarRecord(sess.Brain, b, i, fastMode: true, stopChanges, bands: null, includeRich: true));
            }

            var allMarkers = ExtractMarkers(sess.Brain);
            var newMarkers = sess.LastMarkerCount < allMarkers.Count
                ? allMarkers.GetRange(sess.LastMarkerCount, allMarkers.Count - sess.LastMarkerCount)
                : new List<object>();
            sess.LastMarkerCount = allMarkers.Count;

            return new
            {
                bars = newBarRecords,
                newMarkers,
                zones = ExtractZones(sess.Brain),
                hvn = ExtractHvn(sess.Brain),
                profiles = ExtractProfiles(sess.Brain),
                mtfProfiles = ExtractMtfProfiles(sess.Brain),
                mtfVpocs = ExtractMtfVpocs(sess.Brain),
                cvdCandles = ExtractCvdCandles(sess.Cvd, startBar, sess.BarCount),
                cvdDraws = ExtractCvdDraws(sess.Cvd)
            };
        }

        private static int RunEngine(
            List<string> barFiles,
            string ticksLast, string ticksBid, string ticksAsk,
            string fromDate, string toDate,
            string settingsPath, Dictionary<string, string> settingsOverride,
            string outPath, string auditDir,
            string realtimeFromDate, string renderMode,
            string depthFile, bool compactOutput, bool fastMode)
        {
            return RunEngine(barFiles, ticksLast, ticksBid, ticksAsk, fromDate, toDate, settingsPath, settingsOverride, null, outPath, auditDir, realtimeFromDate, renderMode, depthFile, compactOutput, fastMode, out _, out _, out _);
        }

        private static int RunEngine(
            List<string> barFiles,
            string ticksLast, string ticksBid, string ticksAsk,
            string fromDate, string toDate,
            string settingsPath, Dictionary<string, string> settingsOverride, Dictionary<string, string> cvdSettingsOverride,
            string outPath, string auditDir,
            string realtimeFromDate, string renderMode,
            string depthFile, bool compactOutput, bool fastMode,
            out long msLoad, out long msLoop, out long msJson)
        {
            msLoad = msLoop = msJson = 0;
            var swStage = System.Diagnostics.Stopwatch.StartNew();
            Draw.Events.Clear();
            _prevStopBuy.Clear();
            _prevStopSell.Clear();
            _stopProfileSession = null;

            bool tempAudit = false;
            if (string.IsNullOrEmpty(auditDir))
            {
                auditDir = Path.Combine(Path.GetTempPath(), "BrainStandaloneAudit_" + Guid.NewGuid().ToString("N"));
                tempAudit = true;
            }
            Directory.CreateDirectory(auditDir);
            NinjaTrader.Core.Globals.UserDataDir = auditDir;
            NinjaTrader.Core.Globals.GeneralOptions.TimeZoneInfo = CairoZone;

            var rawBars = new List<CachedBarRow>();
            List<RawTickRecord> rtTicks = null;
            Dictionary<string, QuoteCoverage> quoteCoverage = null;
            if (!string.IsNullOrEmpty(ticksLast))
            {
                string sdFrom = fromDate ?? "2026-11-25";
                string sdTo = toDate ?? "2026-12-03";
                string rtFrom = realtimeFromDate ?? sdTo;
                var built = RawTickRangeBuilder.BuildFromTickFiles(ticksLast, ticksBid, ticksAsk, sdFrom, sdTo, rtFrom);
                rtTicks = built.RealtimeTicks;
                quoteCoverage = built.Coverage;
                foreach (var b in built.Bars)
                {
                    rawBars.Add(new CachedBarRow
                    {
                        sessionDate = b.SessionDate, epochMs = b.EpochMs, chartTime = b.ChartTime,
                        o = b.Open, h = b.High, l = b.Low, c = b.Close,
                        vol = b.Volume, delta = b.Delta, trades = b.Trades, fp = b.Footprint,
                        maxDelta = b.MaxDelta, minDelta = b.MinDelta,
                        firstSeq = b.FirstTickSeq, lastSeq = b.LastTickSeq, tickCount = b.TickCount
                    });
                }
            }
            else
            {
                foreach (var bf in barFiles)
                {
                    rawBars.AddRange(LoadBarsFileCached(bf));
                }
            }

            long realtimeFromMs = long.MaxValue;
            if (!string.IsNullOrEmpty(realtimeFromDate))
            {
                if (long.TryParse(realtimeFromDate, out long msVal)) realtimeFromMs = msVal;
                else
                {
                    // Session starts at 01:00 Cairo (23:00 UTC prior day) or filter by sessionDate match
                    int idx = rawBars.FindIndex(b => b.sessionDate == realtimeFromDate);
                    if (idx >= 0) realtimeFromMs = rawBars[idx].epochMs;
                }
            }
            else
            {
                // Default: run entire feed as Realtime if single file, or from last file if multiple
                realtimeFromMs = barFiles.Count > 1 ? rawBars.First(b => b.sessionDate == Path.GetFileName(barFiles.Last()).Substring(3, 8).Insert(4, "-").Insert(7, "-")).epochMs : long.MinValue;
            }

            var opens = new List<double>();
            var highs = new List<double>();
            var lows = new List<double>();
            var closes = new List<double>();
            var vols = new List<double>();
            var times = new List<DateTime>();

            var volType = new VolumetricBarsType();
            var barsObj = new Bars();
            barsObj.BarsSeries.BarsType = volType;

            var instrument = new Instrument();
            var brain = new OrderFlowContextBrain();

            int curIdx = -1;
            var openSeries = new ListSeries<double>(() => brain.CurrentBar, opens);
            var highSeries = new ListSeries<double>(() => brain.CurrentBar, highs);
            var lowSeries = new ListSeries<double>(() => brain.CurrentBar, lows);
            var closeSeries = new ListSeries<double>(() => brain.CurrentBar, closes);
            var volSeries = new ListSeries<double>(() => brain.CurrentBar, vols);
            var timeSeries = new ListSeries<DateTime>(() => brain.CurrentBar, times);

            brain.Instrument = instrument;
            brain.Bars = barsObj;
            brain.BarsPeriod = new BarsPeriod();
            brain.Input = closeSeries;
            brain.Open = openSeries;
            brain.High = highSeries;
            brain.Low = lowSeries;
            brain.Close = closeSeries;
            brain.Volume = volSeries;
            brain.Time = timeSeries;

            var chartControl = new ChartControl { CanvasLeft = 12, CanvasRight = 1320, ActualWidth = 1400, ActualHeight = 650 };
            var chartScale = new ChartScale { TopY = 16, BottomY = 564 };
            var chartBars = new ChartBars();
            var chartPanel = new ChartPanel { X = 0, Y = 0, W = 1320, H = 600 };
            var renderTarget = new RenderTarget();
            brain.ChartControl = chartControl;
            brain.ChartBars = chartBars;
            brain.ChartPanel = chartPanel;
            brain.RenderTarget = renderTarget;

            Connection.PlaybackConnection = new Connection();

            brain.SetHostState(State.SetDefaults);
            var settingsMap = ReadSettingsCsv(settingsPath);
            if (settingsOverride != null)
            {
                foreach (var kv in settingsOverride)
                    settingsMap[kv.Key] = kv.Value;
            }
            ApplySettings(brain, settingsMap);
            brain.SaveReviewJournal = !fastMode;
            brain.CompactPlaybackReportOnly = fastMode;
            brain.FullRawMarketJournal = !fastMode;
            brain.KeepDepthStripHistory = false;
            if (!string.IsNullOrEmpty(depthFile) && File.Exists(depthFile))
            {
                brain.UseDatabentoReplay = true;
                brain.DatabentoReplayFile = depthFile;
            }

            brain.SetHostState(State.Configure);
            brain.SetHostState(State.DataLoaded);

            var cvd = new CVDDivergencePro();
            var cvdOpenSeries = new ListSeries<double>(() => cvd.CurrentBar, opens);
            var cvdHighSeries = new ListSeries<double>(() => cvd.CurrentBar, highs);
            var cvdLowSeries = new ListSeries<double>(() => cvd.CurrentBar, lows);
            var cvdCloseSeries = new ListSeries<double>(() => cvd.CurrentBar, closes);
            var cvdVolSeries = new ListSeries<double>(() => cvd.CurrentBar, vols);
            var cvdTimeSeries = new ListSeries<DateTime>(() => cvd.CurrentBar, times);
            cvd.Instrument = instrument;
            cvd.Bars = barsObj;
            cvd.BarsPeriod = new BarsPeriod();
            cvd.Input = cvdCloseSeries;
            cvd.Open = cvdOpenSeries;
            cvd.High = cvdHighSeries;
            cvd.Low = cvdLowSeries;
            cvd.Close = cvdCloseSeries;
            cvd.Volume = cvdVolSeries;
            cvd.Time = cvdTimeSeries;
            cvd.ChartControl = chartControl;
            cvd.ChartBars = chartBars;
            cvd.ChartPanel = chartPanel;
            cvd.RenderTarget = renderTarget;
            cvd.SetHostState(State.SetDefaults);
            if (cvdSettingsOverride != null) ApplySettings(cvd, cvdSettingsOverride);
            cvd.SetHostState(State.Configure);
            cvd.SetHostState(State.DataLoaded);
            Draw.ClearOwner(cvd);

            int historicalCount = rawBars.Count(b => b.epochMs < realtimeFromMs);
            if (historicalCount == 0) historicalCount = 0;

            var proposals = new List<object>();
            Action<ChartControl, ContextBrainAgreementProposal> onProposed = (_, p) =>
            {
                proposals.Add(new
                {
                    barTime = p.BarTime.ToString("O"),
                    originTime = p.OriginTime.ToString("O"),
                    isDeferred = p.IsDeferred,
                    direction = p.Direction,
                    votes = p.Votes,
                    referencePrice = p.ReferencePrice,
                    stopPoints = p.MatchedStopPoints,
                    targetPoints = p.MatchedTargetPoints,
                    rule = p.Rule,
                    reasons = p.Reasons,
                    entryReasons = p.EntryReasons.ToString(),
                    entryContext = p.EntryContext
                });
            };
            ContextBrainAgreementFeed.Proposed += onProposed;

            msLoad = swStage.ElapsedMilliseconds;
            swStage.Restart();
            try {
            brain.SetHostState(State.Historical);
            bool inRealtime = false;

            DateTime prevSessionNy = DateTime.MinValue;
            var perBarRecords = new List<object>();
            var renderSamples = new List<object>();

            int tickCursor = 0;
            barsObj.Count = historicalCount;

            int firstRetainedIdx = -1;
            for (int i = 0; i < rawBars.Count; i++)
            {
                var b = rawBars[i];
                if (!inRealtime && b.epochMs >= realtimeFromMs)
                {
                    inRealtime = true;
                    brain.SetHostState(State.Transition);
                    brain.SetHostState(State.Realtime);
                    var deepEfforts = GetField<OrderFlowSniperEngine>(brain, "_deepEfforts");
                    if (deepEfforts != null)
                    {
                        deepEfforts.SetHostState(State.Transition);
                        deepEfforts.SetHostState(State.Realtime);
                    }
                }

                DateTime curSessionNy = SessionKeyNy(b.chartTime);
                barsObj.IsFirstBarOfSession = (i == 0) || (curSessionNy != prevSessionNy);
                prevSessionNy = curSessionNy;

                // Bar i is still forming while its own market events run, exactly as in NinjaTrader with
                // Calculate.OnBarClose. The series therefore carries a shell (open only, no volume, no
                // footprint) until the events have been dispatched; the finished values replace it below,
                // before OnBarUpdate sees the bar.
                opens.Add(b.o);
                highs.Add(b.o);
                lows.Add(b.o);
                closes.Add(b.o);
                vols.Add(0);
                times.Add(b.chartTime);
                volType.Volumes.Add(new VolumetricBarVolumes(b.o, b.o, 0, 0, 0, 0, 0, 0.25, Array.Empty<long[]>()));

                if (inRealtime) barsObj.Count = i + 1;
                curIdx = i;

                // Feed raw MarketData events in Realtime (StopRun, AggressiveSweep, AlgoRadar, BBO).
                // Every exported Bid, Ask and Last event is dispatched separately, in file order.
                if (inRealtime)
                {
                    // Their handlers run while i is the forming bar, so CurrentBar (and the cached
                    // _currentBarIdx) must be i, not i - 1.
                    brain.SetFormingBar(i);
                    if (rtTicks != null && b.lastSeq > 0)
                    {
                        while (tickCursor < rtTicks.Count && rtTicks[tickCursor].Seq <= b.lastSeq)
                        {
                            var tk = rtTicks[tickCursor++];
                            if (tk.Type == MarketDataType.Bid)
                            {
                                brain.InvokeOnMarketData(new MarketDataEventArgs { MarketDataType = MarketDataType.Bid, Price = tk.Price, Time = tk.ChartTime });
                                continue;
                            }
                            if (tk.Type == MarketDataType.Ask)
                            {
                                brain.InvokeOnMarketData(new MarketDataEventArgs { MarketDataType = MarketDataType.Ask, Price = tk.Price, Time = tk.ChartTime });
                                continue;
                            }
                            brain.InvokeOnMarketData(new MarketDataEventArgs
                            {
                                MarketDataType = MarketDataType.Last,
                                Price = tk.Price,
                                Bid = tk.Bid,
                                Ask = tk.Ask,
                                Volume = tk.Volume,
                                Time = tk.ChartTime
                            });
                        }
                    }
                    else
                    {
                        brain.InvokeOnMarketData(new MarketDataEventArgs
                        {
                            MarketDataType = MarketDataType.Last,
                            Price = b.c,
                            Volume = Math.Max(1, b.vol),
                            Time = b.chartTime
                        });
                    }
                }

                // Close the forming bar: real OHLC, volume, delta, footprint and trade counts.
                opens[i] = b.o;
                highs[i] = b.h;
                lows[i] = b.l;
                closes[i] = b.c;
                vols[i] = b.vol;
                volType.Volumes[i] = new VolumetricBarVolumes(b.l, b.h, b.vol, b.trades, b.delta, b.maxDelta, b.minDelta, 0.25, b.fp);

                // OnBarUpdate must run exactly once per bar, and not before the bar is complete.
                if (brain._barUpdateCount != i)
                    throw new InvalidOperationException($"OnBarUpdate already ran {brain._barUpdateCount} times before bar {i} closed; the event cycle advanced a bar early.");
                brain.Update(i, 0);
                if (brain._barUpdateCount != i + 1)
                    throw new InvalidOperationException($"OnBarUpdate ran {brain._barUpdateCount} times after bar {i}; expected {i + 1}.");
                cvd.Update(i, 0);

                if (b.sessionDate != _stopProfileSession)
                {
                    _stopProfileSession = b.sessionDate;
                    _prevStopBuy.Clear();
                    _prevStopSell.Clear();
                }
                var stopChanges = (!compactOutput || b.epochMs >= realtimeFromMs)
                    ? CaptureStopProfileDelta(
                        GetField<Dictionary<long, long>>(brain, "_stopProfileBuy"),
                        GetField<Dictionary<long, long>>(brain, "_stopProfileSell"))
                    : null;

                var bands = fastMode ? null : CaptureBands(brain, i);

                bool shouldRender = !fastMode && (renderMode == "all"
                    || (renderMode == "last" && i == rawBars.Count - 1)
                    || (renderMode == "signals" && (brain.GetLiveSnapshot()?.LastZoneReactionDir != 0 || GetMemberValue(GetField<object>(brain, "_latestReview"), "EffortLabel") != null || proposals.Count > 0)));

                if (shouldRender)
                {
                    int winFrom = Math.Max(0, i - 83);
                    chartBars.FromIndex = winFrom;
                    chartBars.ToIndex = i;
                    chartBars.Count = i + 1;
                    chartControl.FromIndex = winFrom;
                    chartControl.ToIndex = i;
                    double lo = lows.Skip(winFrom).Take(i - winFrom + 1).Min();
                    double hi = highs.Skip(winFrom).Take(i - winFrom + 1).Max();
                    double pad = Math.Max(1.0, (hi - lo) * 0.08);
                    chartScale.MinValue = lo - pad;
                    chartScale.MaxValue = hi + pad;
                    renderTarget.Commands.Clear();
                    brain.InvokeOnRender(chartControl, chartScale, renderTarget, chartBars, chartPanel);
                    if (renderMode == "last" || renderSamples.Count < 10)
                    {
                        renderSamples.Add(new
                        {
                            bar = i,
                            epochMs = b.epochMs,
                            commandCount = renderTarget.Commands.Count,
                            commands = renderMode == "last" ? renderTarget.Commands.ToArray() : renderTarget.Commands.Take(40).ToArray()
                        });
                    }
                }

                if (!compactOutput || b.epochMs >= realtimeFromMs)
                {
                    if (firstRetainedIdx < 0) firstRetainedIdx = i;
                    bool includeRich = !fastMode || i >= rawBars.Count - 80;
                    perBarRecords.Add(BuildBarRecord(brain, b, i, fastMode, stopChanges, bands, includeRich));
                }
            }

            msLoop = swStage.ElapsedMilliseconds;
            swStage.Restart();

            // Capture internal zones and markers BEFORE Terminated clears them!
            var markersOut = ExtractMarkers(brain);
            var zonesOut = ExtractZones(brain);
            var hvnOut = ExtractHvn(brain);
            var profilesOut = ExtractProfiles(brain);
            var mtfProfilesOut = ExtractMtfProfiles(brain);
            var mtfVpocsOut = ExtractMtfVpocs(brain);
            int cvdFrom = firstRetainedIdx >= 0 ? firstRetainedIdx : rawBars.Count;
            var cvdCandlesOut = ExtractCvdCandles(cvd, cvdFrom, rawBars.Count);
            var cvdDrawsOut = ExtractCvdDraws(cvd);
            var finalSnap = brain.GetLiveSnapshot();

            brain.SetHostState(State.Terminated);
            cvd.SetHostState(State.Terminated);
            Draw.ClearOwner(cvd);

            var reviewDir = Path.Combine(auditDir, "db", "ContextBrainReview");
            var auditFiles = Directory.Exists(reviewDir) ? Directory.GetFiles(reviewDir) : Array.Empty<string>();

            var result = new
            {
                totalBars = rawBars.Count,
                historicalBars = historicalCount,
                realtimeBars = rawBars.Count - historicalCount,
                logs = brain.Logs,
                auditFiles,
                drawToolsEvents = Draw.Events,
                quoteCoverage = quoteCoverage == null ? null : quoteCoverage.ToDictionary(
                    kv => kv.Key,
                    kv => (object)new
                    {
                        from = kv.Value.MinMs == long.MaxValue ? (long?)null : kv.Value.MinMs,
                        to = kv.Value.MaxMs == long.MinValue ? (long?)null : kv.Value.MaxMs,
                        bidEvents = kv.Value.BidEvents,
                        askEvents = kv.Value.AskEvents,
                        complete = kv.Value.Complete
                    }),
                markers = markersOut,
                zones = zonesOut,
                hvn = hvnOut,
                profiles = profilesOut,
                mtfProfiles = mtfProfilesOut,
                mtfVpocs = mtfVpocsOut,
                cvdCandles = cvdCandlesOut,
                cvdDraws = cvdDrawsOut,
                proposals,
                finalSnapshot = finalSnap,
                renderSamples,
                bars = perBarRecords
            };

            if (!string.IsNullOrEmpty(outPath))
            {
                var dir = Path.GetDirectoryName(Path.GetFullPath(outPath));
                if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
                using (var outFs = File.Create(outPath))
                {
                    JsonSerializer.Serialize(outFs, result);
                }
            }
            else
            {
                Console.WriteLine(JsonSerializer.Serialize(new
                {
                    totalBars = rawBars.Count,
                    markers = markersOut.Count,
                    proposals = proposals.Count,
                    auditFiles
                }, new JsonSerializerOptions { WriteIndented = true }));
            }
            msJson = swStage.ElapsedMilliseconds;

            return 0;
            }
            finally
            {
                ContextBrainAgreementFeed.Proposed -= onProposed;
                if (tempAudit)
                {
                    try { Directory.Delete(auditDir, true); } catch { }
                }
            }
        }

        private static object BuildBarRecord(
            OrderFlowContextBrain brain, CachedBarRow b, int i, bool fastMode,
            List<object[]> stopChanges, List<object[]> bands, bool includeRich)
        {
            var latestReview = GetField<object>(brain, "_latestReview");
            var snap = brain.GetLiveSnapshot();
            var strip = GetMemberValue(latestReview, "DirectionStrip");
            var bullAudit = GetMemberValue(latestReview, "BullAudit");
            var bearAudit = GetMemberValue(latestReview, "BearAudit");
            var prop = GetMemberValue(latestReview, "AgreementProposal") as ContextBrainAgreementProposal;
            var deferredProp = GetField<ContextBrainAgreementProposal>(brain, "resolvedAgreement");
            var tape = GetMemberValue(latestReview, "Tape");
            ulong bullFeat = 0, bearFeat = 0;
            if (!fastMode)
            {
                var readFeatMethod = typeof(OrderFlowContextBrain).GetMethod("ReadAgreementFeatures", BindingFlags.Instance | BindingFlags.NonPublic);
                if (readFeatMethod != null && latestReview != null && snap != null)
                {
                    var argsB = new object[] { latestReview, snap, 1, bullAudit, false };
                    bullFeat = (ulong)readFeatMethod.Invoke(brain, argsB);
                    var argsS = new object[] { latestReview, snap, -1, bearAudit, false };
                    bearFeat = (ulong)readFeatMethod.Invoke(brain, argsS);
                }
            }
            bool rich = includeRich || prop != null || deferredProp != null;
            return new
            {
                sessionDate = b.sessionDate,
                bar = i,
                epochMs = b.epochMs,
                chartTime = fastMode ? null : b.chartTime.ToString("O"),
                open = b.o, high = b.h, low = b.l, close = b.c,
                volume = b.vol, delta = b.delta, maxDelta = b.maxDelta, minDelta = b.minDelta, trades = b.trades,
                firstTickSeq = b.firstSeq, lastTickSeq = b.lastSeq, tickCount = b.tickCount,
                footprint = fastMode ? null : b.fp,
                bands,
                stopProfile = stopChanges,
                cvd = GetMemberValue(latestReview, "CumulativeDelta"),
                poc = GetMemberValue(latestReview, "Poc"),
                vah = GetMemberValue(latestReview, "SessionVah"),
                val = GetMemberValue(latestReview, "SessionVal"),
                vwap = GetMemberValue(latestReview, "SessionVwap"),
                vwapStd = GetMemberValue(latestReview, "SessionVwapDeviation"),
                profileShape = snap?.ProfileShape,
                poorHigh = snap?.PoorHigh,
                poorLow = snap?.PoorLow,
                regime = snap?.Regime.ToString(),
                regimeLabel = snap?.RegimeLabel,
                allowedDir = snap?.AllowedDirection,
                structureTag = snap?.LastStructureTag,
                structureTrend = snap?.StructureTrend,
                structureSignal = brain.OfStructureSignal?.GetValueAt(i) ?? 0,
                earlyAbsSignal = brain.EarlyAbsorptionSignal?.GetValueAt(i) ?? 0,
                retest50Signal = brain.Retest50EntrySignal?.GetValueAt(i) ?? 0,
                zoneReactionSignal = brain.ZoneReactionSignal?.GetValueAt(i) ?? 0,
                analyticalSignal = brain.AnalyticalSignal?.GetValueAt(i) ?? 0,
                stopRunSignal = brain.StopRunSignal?.GetValueAt(i) ?? 0,
                hud = (!rich || snap == null) ? null : new
                {
                    bullProb = snap.BullProbPct,
                    bearProb = snap.BearProbPct,
                    algoText = snap.AlgoRadarText,
                    actionBadge = snap.ActionBadge,
                    actionDetail = snap.ActionDetail,
                    recProfile = snap.RecommendedProfile,
                    isPosGex = snap.IsPositiveGex,
                    hasL2 = snap.HasLiveL2,
                    bidLvls = snap.LiveBidLevels,
                    askLvls = snap.LiveAskLevels,
                    nearBid = snap.NearBidContracts,
                    nearAsk = snap.NearAskContracts,
                    setupBanner = snap.ActiveSetupBanner,
                    l2Event = snap.LastL2EventText,
                    upTarget = snap.RealisticUpTarget,
                    upLabel = snap.RealisticUpTargetLabel,
                    downTarget = snap.RealisticDownTarget,
                    downLabel = snap.RealisticDownTargetLabel,
                    cvdTrain = snap.CvdFreightTrain
                },
                heavyBid = GetMemberValue(latestReview, "HeavyBid"),
                heavyAsk = GetMemberValue(latestReview, "HeavyAsk"),
                heavyBidTick = GetMemberValue(latestReview, "HeavyBidTick"),
                heavyAskTick = GetMemberValue(latestReview, "HeavyAskTick"),
                hvnLow = GetMemberValue(latestReview, "HvnLow"),
                hvnHigh = GetMemberValue(latestReview, "HvnHigh"),
                hvnPeak = GetMemberValue(latestReview, "HvnPeak"),
                hvnTouched = GetMemberValue(latestReview, "HvnTouched"),
                effortScore = GetMemberValue(latestReview, "EffortScore"),
                effortLabel = GetMemberValue(latestReview, "EffortLabel"),
                effortCvd = GetMemberValue(latestReview, "EffortCvd"),
                effortEma = GetMemberValue(latestReview, "EffortEma"),
                tape = tape == null ? null : new
                {
                    seconds = GetMemberValue(tape, "Seconds"),
                    tradesPerSec = GetMemberValue(tape, "TradesPerSecond"),
                    contractsPerSec = GetMemberValue(tape, "ContractsPerSecond"),
                    deltaPerSec = GetMemberValue(tape, "DeltaPerSecond"),
                    ratio = GetMemberValue(tape, "Ratio"),
                    phaseRatio = GetMemberValue(tape, "PhaseRatio"),
                    accel = GetMemberValue(tape, "Acceleration"),
                    fast = GetMemberValue(tape, "Fast"),
                    dir = GetMemberValue(tape, "Direction"),
                    response = GetMemberValue(tape, "Response"),
                    streak = GetMemberValue(tape, "Streak"),
                    reclaim = GetMemberValue(tape, "StallReclaimDirection")
                },
                bullAudit = bullAudit == null ? null : new
                {
                    score = GetMemberValue(bullAudit, "Score"),
                    zonePts = GetMemberValue(bullAudit, "ZonePoints"),
                    cvdPts = GetMemberValue(bullAudit, "CvdPoints"),
                    patPts = GetMemberValue(bullAudit, "PatternPoints"),
                    extraPts = GetMemberValue(bullAudit, "ExtraPoints"),
                    pattern = GetMemberValue(bullAudit, "Pattern"),
                    sources = GetMemberValue(bullAudit, "Sources"),
                    decision = GetMemberValue(bullAudit, "Decision"),
                    cvdSource = GetMemberValue(bullAudit, "CvdSource")
                },
                bearAudit = bearAudit == null ? null : new
                {
                    score = GetMemberValue(bearAudit, "Score"),
                    zonePts = GetMemberValue(bearAudit, "ZonePoints"),
                    cvdPts = GetMemberValue(bearAudit, "CvdPoints"),
                    patPts = GetMemberValue(bearAudit, "PatternPoints"),
                    extraPts = GetMemberValue(bearAudit, "ExtraPoints"),
                    pattern = GetMemberValue(bearAudit, "Pattern"),
                    sources = GetMemberValue(bearAudit, "Sources"),
                    decision = GetMemberValue(bearAudit, "Decision"),
                    cvdSource = GetMemberValue(bearAudit, "CvdSource")
                },
                agreementVotes = GetMemberValue(latestReview, "AgreementVotes"),
                agreementWinner = GetMemberValue(latestReview, "AgreementWinner"),
                agreementEntry = GetMemberValue(latestReview, "AgreementEntry"),
                agreementStop = GetMemberValue(latestReview, "AgreementStop"),
                agreementTarget = GetMemberValue(latestReview, "AgreementTarget"),
                bullFeaturesHex = fastMode ? null : bullFeat.ToString("X"),
                bearFeaturesHex = fastMode ? null : bearFeat.ToString("X"),
                proposal = prop == null ? null : new
                {
                    dir = prop.Direction, votes = prop.Votes, refPx = prop.ReferencePrice,
                    stop = prop.MatchedStopPoints, target = prop.MatchedTargetPoints,
                    rule = prop.Rule, reasons = prop.Reasons,
                    entryReasons = prop.EntryReasons.ToString(), entryContext = prop.EntryContext
                },
                deferred = deferredProp == null ? null : new
                {
                    dir = deferredProp.Direction, votes = deferredProp.Votes, refPx = deferredProp.ReferencePrice,
                    stop = deferredProp.MatchedStopPoints, target = deferredProp.MatchedTargetPoints,
                    rule = deferredProp.Rule, reasons = deferredProp.Reasons,
                    originTime = deferredProp.OriginTime.ToString("O"),
                    entryReasons = deferredProp.EntryReasons.ToString(), entryContext = deferredProp.EntryContext
                },
                directionStrip = strip == null ? null : new
                {
                    preferredLevel = GetMemberValue(strip, "PreferredLevel"),
                    directions = GetMemberValue(strip, "Directions"),
                    notes = rich ? GetMemberValue(strip, "Notes") : null
                },
                zone = GetMemberValue(latestReview, "Zone"),
                read = GetMemberValue(latestReview, "Read"),
                events = GetMemberValue(latestReview, "Events"),
                sessionPhase = GetMemberValue(latestReview, "SessionPhase"),
                sessionPhaseStart = GetMemberValue(latestReview, "SessionPhaseStart"),
                mtfContext = latestReview == null ? null : new
                {
                    bullHits = (GetMemberValue(latestReview, "MtfBullHits") as string)?.Split(',', StringSplitOptions.RemoveEmptyEntries) ?? Array.Empty<string>(),
                    bearHits = (GetMemberValue(latestReview, "MtfBearHits") as string)?.Split(',', StringSplitOptions.RemoveEmptyEntries) ?? Array.Empty<string>(),
                    scoreDelta = GetMemberValue(latestReview, "MtfScoreDelta") is int d ? d : 0
                }
            };
        }

        private static Dictionary<long, long> _prevStopBuy = new Dictionary<long, long>();
        private static Dictionary<long, long> _prevStopSell = new Dictionary<long, long>();
        private static string _stopProfileSession = null;

        private static readonly HashSet<long> _stopKeys = new HashSet<long>();

        private static List<object[]> CaptureStopProfileDelta(
            Dictionary<long, long> buy, Dictionary<long, long> sell,
            Dictionary<long, long> prevBuy = null, Dictionary<long, long> prevSell = null)
        {
            prevBuy ??= _prevStopBuy;
            prevSell ??= _prevStopSell;
            var changes = new List<object[]>();
            var keys = _stopKeys;
            keys.Clear();
            if (buy != null) foreach (var kv in buy) keys.Add(kv.Key);
            if (sell != null) foreach (var kv in sell) keys.Add(kv.Key);
            foreach (var kv in prevBuy) keys.Add(kv.Key);
            foreach (var kv in prevSell) keys.Add(kv.Key);

            foreach (long key in keys)
            {
                long b = 0, s = 0, pb = 0, ps = 0;
                buy?.TryGetValue(key, out b);
                sell?.TryGetValue(key, out s);
                prevBuy.TryGetValue(key, out pb);
                prevSell.TryGetValue(key, out ps);
                if (b == pb && s == ps) continue;

                changes.Add(new object[] { key, b, s });
                if (b == 0 && s == 0)
                {
                    prevBuy.Remove(key);
                    prevSell.Remove(key);
                }
                else
                {
                    prevBuy[key] = b;
                    prevSell[key] = s;
                }
            }
            return changes;
        }

        private static List<double[]> ExtractCvdCandles(CVDDivergencePro cvd, int fromBar, int toBarExclusive)
        {
            var list = new List<double[]>();
            if (cvd == null || fromBar >= toBarExclusive) return list;
            var sOpen = GetField<NinjaTrader.NinjaScript.Series<double>>(cvd, "cvdOpen");
            var sHigh = GetField<NinjaTrader.NinjaScript.Series<double>>(cvd, "cvdHigh");
            var sLow = GetField<NinjaTrader.NinjaScript.Series<double>>(cvd, "cvdLow");
            var sClose = GetField<NinjaTrader.NinjaScript.Series<double>>(cvd, "cvdClose");
            if (sOpen == null || sHigh == null || sLow == null || sClose == null) return list;
            int start = Math.Max(0, fromBar);
            for (int i = start; i < toBarExclusive; i++)
            {
                if (!sClose.IsValidDataPointAt(i)) continue;
                list.Add(new[]
                {
                    (double)i,
                    sOpen.GetValueAt(i),
                    sHigh.GetValueAt(i),
                    sLow.GetValueAt(i),
                    sClose.GetValueAt(i)
                });
            }
            return list;
        }

        private static List<object> ExtractCvdDraws(CVDDivergencePro cvd)
        {
            var list = new List<object>();
            if (cvd == null) return list;
            if (!Draw.ObjectsByOwner.TryGetValue(cvd, out var map)) return list;
            foreach (var rec in map.Values)
            {
                list.Add(new
                {
                    kind = rec.Kind,
                    tag = rec.Tag,
                    bar = rec.Bar,
                    price = rec.Price,
                    startBar = rec.StartBar,
                    startPrice = rec.StartPrice,
                    text = rec.Text,
                    color = rec.ColorHex,
                    width = rec.Width,
                    dash = rec.Dash,
                    onPricePanel = rec.OnPricePanel,
                    yPixelOffset = rec.YPixelOffset
                });
            }
            return list;
        }

        private static List<object> ExtractMarkers(OrderFlowContextBrain brain)
        {
            var list = new List<object>();
            var raw = GetField<IEnumerable>(brain, "_chartMarkers");
            if (raw == null) return list;
            foreach (var m in raw)
            {
                list.Add(new
                {
                    bar = GetMemberValue(m, "BarIdx"),
                    price = GetMemberValue(m, "Price"),
                    isBull = GetMemberValue(m, "IsBull"),
                    isStar = GetMemberValue(m, "IsStar"),
                    kind = GetMemberValue(m, "Kind")?.ToString(),
                    tag = GetMemberValue(m, "CustomTag")
                });
            }
            return list;
        }

        private static List<object[]> CaptureBands(OrderFlowContextBrain brain, int barIdx)
        {
            var bands = new List<object[]>();
            void Add(string kind, object z, string startName, string bottomName, string topName, string bullName)
            {
                object start = GetMemberValue(z, startName);
                object bottom = GetMemberValue(z, bottomName);
                object top = GetMemberValue(z, topName);
                if (bottom == null || top == null) return;
                double lo = Convert.ToDouble(bottom, CultureInfo.InvariantCulture);
                double hi = Convert.ToDouble(top, CultureInfo.InvariantCulture);
                if (!(hi > lo)) return;
                bool isBull = GetMemberValue(z, bullName) is bool bull && bull;
                bands.Add(new object[] { kind, isBull ? 1 : -1, start ?? -1, lo, hi });
            }
            void Each(IEnumerable list, Action<object> visit)
            {
                if (list == null) return;
                foreach (var item in list) visit(item);
            }

            Each(GetField<IEnumerable>(brain, "_activeImbalanceZones"),
                z => Add("Stack", z, "StartBarIdx", "BottomPrice", "TopPrice", "IsBull"));
            Each(GetField<IEnumerable>(brain, "_saturationZones"),
                z => Add("absorption", z, "StartBarIdx", "BottomPrice", "TopPrice", "IsBull"));
            Each(GetField<IEnumerable>(brain, "_retest50Zones"), z =>
            {
                if (Equals(GetMemberValue(z, "IsInvalidated"), true)) return;
                if (Equals(GetMemberValue(z, "IsFrozen"), true) || Equals(GetMemberValue(z, "IsTapped"), true))
                {
                    object end = GetMemberValue(z, "EndBarIdx");
                    int endBar = end == null ? -1 : Convert.ToInt32(end, CultureInfo.InvariantCulture);
                    if (endBar >= 0 && endBar < barIdx) return;
                }
                Add("retest", z, "StartBarIdx", "ZoneBottom", "ZoneTop", "IsBull");
            });
            var deepEfforts = GetField<OrderFlowSniperEngine>(brain, "_deepEfforts");
            if (deepEfforts != null)
                Each(GetField<IEnumerable>(deepEfforts, "_zones"), z =>
                {
                    object end = GetMemberValue(z, "EndBar");
                    int endBar = end == null ? -1 : Convert.ToInt32(end, CultureInfo.InvariantCulture);
                    if (endBar >= 0 && endBar < barIdx) return;
                    Add("effort", z, "StartBar", "Bottom", "Top", "IsBullish");
                });
            return bands;
        }

        private static object ExtractZones(OrderFlowContextBrain brain)
        {
            var stack = new List<object>();
            foreach (var name in new[] { "_activeImbalanceZones", "_closedImbalanceZones" })
            {
                var raw = GetField<IEnumerable>(brain, name);
                if (raw == null) continue;
                foreach (var z in raw)
                {
                    stack.Add(new
                    {
                        active = name == "_activeImbalanceZones",
                        startBar = GetMemberValue(z, "StartBarIdx"),
                        endBar = GetMemberValue(z, "EndBarIdx"),
                        firstTouchBar = GetMemberValue(z, "FirstTouchBar"),
                        holdBar = GetMemberValue(z, "HoldBar"),
                        bottom = GetMemberValue(z, "BottomPrice"),
                        top = GetMemberValue(z, "TopPrice"),
                        isBull = GetMemberValue(z, "IsBull")
                    });
                }
            }

            var absorption = new List<object>();
            foreach (var name in new[] { "_saturationZones", "_closedSaturationZones" })
            {
                var raw = GetField<IEnumerable>(brain, name);
                if (raw == null) continue;
                foreach (var z in raw)
                {
                    absorption.Add(new
                    {
                        active = name == "_saturationZones",
                        startBar = GetMemberValue(z, "StartBarIdx"),
                        endBar = GetMemberValue(z, "EndBarIdx"),
                        firstTouchBar = GetMemberValue(z, "FirstTouchBar"),
                        holdBar = GetMemberValue(z, "HoldBar"),
                        bottom = GetMemberValue(z, "BottomPrice"),
                        top = GetMemberValue(z, "TopPrice"),
                        isBull = GetMemberValue(z, "IsBull"),
                        isFilled = GetMemberValue(z, "IsFilled"),
                        isIceberg = GetMemberValue(z, "IsIceberg"),
                        label = GetMemberValue(z, "BaseLabel"),
                        testCount = GetMemberValue(z, "TestCount")
                    });
                }
            }

            var retest50 = new List<object>();
            var rRaw = GetField<IEnumerable>(brain, "_retest50Zones");
            if (rRaw != null)
            {
                foreach (var z in rRaw)
                {
                    retest50.Add(new
                    {
                        startBar = GetMemberValue(z, "StartBarIdx"),
                        endBar = GetMemberValue(z, "EndBarIdx"),
                        origin = GetMemberValue(z, "OriginPrice"),
                        extreme = GetMemberValue(z, "ExtremePrice"),
                        mid = GetMemberValue(z, "Mid50Price"),
                        bottom = GetMemberValue(z, "ZoneBottom"),
                        top = GetMemberValue(z, "ZoneTop"),
                        isBull = GetMemberValue(z, "IsBull"),
                        isTapped = GetMemberValue(z, "IsTapped"),
                        isInvalidated = GetMemberValue(z, "IsInvalidated"),
                        isFrozen = GetMemberValue(z, "IsFrozen")
                    });
                }
            }

            var effort = new List<object>();
            var deepEfforts = GetField<OrderFlowSniperEngine>(brain, "_deepEfforts");
            if (deepEfforts != null)
            {
                var eRaw = GetField<IEnumerable>(deepEfforts, "_zones");
                if (eRaw != null)
                {
                    foreach (var z in eRaw)
                    {
                        effort.Add(new
                        {
                            startBar = GetMemberValue(z, "StartBar"),
                            endBar = GetMemberValue(z, "EndBar"),
                            bottom = GetMemberValue(z, "Bottom"),
                            top = GetMemberValue(z, "Top"),
                            isBull = GetMemberValue(z, "IsBullish"),
                            touchCount = GetMemberValue(z, "TouchCount"),
                            lastTouchBar = GetMemberValue(z, "LastTouchBar")
                        });
                    }
                }
            }

            var pocs = new List<object>();
            var pRaw = GetField<IEnumerable>(brain, "_pocHistory");
            if (pRaw != null)
            {
                foreach (var p in pRaw)
                {
                    pocs.Add(new
                    {
                        startBar = GetMemberValue(p, "StartBarIdx"),
                        endBar = GetMemberValue(p, "EndBarIdx"),
                        price = GetMemberValue(p, "Price"),
                        isVirgin = GetMemberValue(p, "IsVirgin"),
                        isFilled = GetMemberValue(p, "IsFilled")
                    });
                }
            }

            return new { stack, absorption, retest50, effort, pocs };
        }

        private static object ExtractHvn(OrderFlowContextBrain brain)
        {
            var study = GetField<AtasHvnStudy>(brain, "_atasHvnStudy");
            if (study == null) return null;
            var nodes = study.GetVisible(0, int.MaxValue, true).Select(n => new
            {
                low = n.Low * 0.25, high = n.High * 0.25, peak = n.Peak,
                ask = n.Ask, bid = n.Bid, isPoc = n.IsPoc, poc = n.PocTick * 0.25,
                startBar = n.StartBar, profileEnd = n.ProfileEnd, touchBar = n.TouchBar
            }).ToArray();
            var histograms = study.GetHistograms(0, int.MaxValue, true).Select(h => new
            {
                first = h.First, last = h.Last, peak = h.Peak, poc = h.PocTick * 0.25,
                volume = h.Volume.Select(kv => new object[] { kv.Key * 0.25, kv.Value }).ToArray()
            }).ToArray();
            return new { nodes, histograms };
        }

        private static List<object> ExtractProfiles(OrderFlowContextBrain brain)
        {
            var list = new List<object>();
            var closed = GetField<IEnumerable>(brain, "_closedVolumeProfiles");
            if (closed != null)
            {
                foreach (var p in closed) list.Add(ReadProfile(p));
            }
            var current = GetField<object>(brain, "_currentVolumeProfile");
            if (current != null) list.Add(ReadProfile(current));
            return list;

            static object ReadProfile(object p)
            {
                var vol = GetMemberValue(p, "Volume") as KeyValuePair<long, long>[];
                var delta = GetMemberValue(p, "Delta") as Dictionary<long, long>;
                return new
                {
                    startBar = GetMemberValue(p, "StartBar"),
                    endBar = GetMemberValue(p, "EndBar"),
                    poc = GetMemberValue(p, "Poc"),
                    vah = GetMemberValue(p, "Vah"),
                    val = GetMemberValue(p, "Val"),
                    rows = vol?.Select(kv => new object[] { kv.Key * 0.25, kv.Value, delta != null && delta.TryGetValue(kv.Key, out var d) ? d : 0L }).ToArray()
                };
            }
        }

        private static List<object> ExtractMtfProfiles(OrderFlowContextBrain brain)
        {
            var list = new List<object>();
            var closed = GetField<IEnumerable>(brain, "_mtfClosedProfiles");
            if (closed != null)
            {
                foreach (var p in closed) list.Add(ReadClosed(p));
            }
            var activeDict = GetField<IDictionary>(brain, "_mtfActiveBuckets");
            if (activeDict != null)
            {
                foreach (DictionaryEntry entry in activeDict)
                {
                    var a = entry.Value;
                    var vol = GetMemberValue(a, "Vol") as Dictionary<long, long>;
                    var delta = GetMemberValue(a, "Delta") as Dictionary<long, long>;
                    if (vol == null || vol.Count == 0) continue;
                    list.Add(new
                    {
                        tf = GetMemberValue(a, "Tf"),
                        bucketId = GetMemberValue(a, "BucketId"),
                        startBar = GetMemberValue(a, "StartBar"),
                        endBar = GetMemberValue(a, "EndBar"),
                        startMs = GetMemberValue(a, "StartMs"),
                        endMs = GetMemberValue(a, "EndMs"),
                        isDeveloping = true,
                        poc = GetMemberValue(a, "Poc"),
                        vah = GetMemberValue(a, "Vah"),
                        val = GetMemberValue(a, "Val"),
                        totalVolume = GetMemberValue(a, "TotalVolume"),
                        netDelta = GetMemberValue(a, "NetDelta"),
                        rows = vol.OrderBy(kv => kv.Key)
                            .Select(kv => new object[] { kv.Key * 0.25, kv.Value, delta != null && delta.TryGetValue(kv.Key, out var d) ? d : 0L })
                            .ToArray()
                    });
                }
            }
            return list;

            static object ReadClosed(object p)
            {
                var vol = GetMemberValue(p, "Volume") as KeyValuePair<long, long>[];
                var delta = GetMemberValue(p, "Delta") as Dictionary<long, long>;
                return new
                {
                    tf = GetMemberValue(p, "Tf"),
                    bucketId = GetMemberValue(p, "BucketId"),
                    startBar = GetMemberValue(p, "StartBar"),
                    endBar = GetMemberValue(p, "EndBar"),
                    startMs = GetMemberValue(p, "StartMs"),
                    endMs = GetMemberValue(p, "EndMs"),
                    isDeveloping = false,
                    poc = GetMemberValue(p, "Poc"),
                    vah = GetMemberValue(p, "Vah"),
                    val = GetMemberValue(p, "Val"),
                    totalVolume = GetMemberValue(p, "TotalVolume"),
                    netDelta = GetMemberValue(p, "NetDelta"),
                    rows = vol?.Select(kv => new object[] { kv.Key * 0.25, kv.Value, delta != null && delta.TryGetValue(kv.Key, out var d) ? d : 0L }).ToArray()
                };
            }
        }

        private static List<object> ExtractMtfVpocs(OrderFlowContextBrain brain)
        {
            var list = new List<object>();
            var vpocs = GetField<IEnumerable>(brain, "_mtfVirginPocs");
            if (vpocs == null) return list;
            foreach (var vp in vpocs)
            {
                list.Add(new
                {
                    tf = GetMemberValue(vp, "Tf"),
                    bucketId = GetMemberValue(vp, "BucketId"),
                    price = GetMemberValue(vp, "Price"),
                    startBar = GetMemberValue(vp, "StartBar"),
                    filledBar = GetMemberValue(vp, "FilledBar"),
                    isVirgin = GetMemberValue(vp, "IsVirgin")
                });
            }
            return list;
        }
    }
}
