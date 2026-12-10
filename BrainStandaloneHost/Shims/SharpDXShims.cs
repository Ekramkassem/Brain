using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

namespace SharpDX
{
    public readonly struct Vector2
    {
        public Vector2(float x, float y) { X = x; Y = y; }
        public readonly float X, Y;
    }

    public readonly struct RectangleF
    {
        public RectangleF(float x, float y, float width, float height)
        {
            X = x; Y = y; Width = width; Height = height;
        }
        public readonly float X, Y, Width, Height;
        public float Left => X;
        public float Top => Y;
        public float Right => X + Width;
        public float Bottom => Y + Height;
    }

    public readonly struct Color
    {
        public Color(int r, int g, int b, int a = 255) { R = (byte)r; G = (byte)g; B = (byte)b; A = (byte)a; }
        public Color(byte r, byte g, byte b, byte a) { R = r; G = g; B = b; A = a; }
        public readonly byte R, G, B, A;
        public int ToRgba(float opacity = 1f)
        {
            int a = Math.Clamp((int)Math.Round(A * opacity), 0, 255);
            return (R << 24) | (G << 16) | (B << 8) | a;
        }
    }

    public readonly struct Color4
    {
        public Color4(float r, float g, float b, float a) { Red = r; Green = g; Blue = b; Alpha = a; }
        public readonly float Red, Green, Blue, Alpha;
    }

    public readonly struct Matrix3x2
    {
        public readonly float M11, M12, M21, M22, M31, M32;
        public Matrix3x2(float m11, float m12, float m21, float m22, float m31, float m32)
        {
            M11 = m11; M12 = m12; M21 = m21; M22 = m22; M31 = m31; M32 = m32;
        }
        public static Matrix3x2 Identity => new Matrix3x2(1, 0, 0, 1, 0, 0);
        public static Matrix3x2 Translation(float x, float y) => new Matrix3x2(1, 0, 0, 1, x, y);
        public static Matrix3x2 operator *(Matrix3x2 a, Matrix3x2 b)
        {
            return new Matrix3x2(
                a.M11 * b.M11 + a.M12 * b.M21,
                a.M11 * b.M12 + a.M12 * b.M22,
                a.M21 * b.M11 + a.M22 * b.M21,
                a.M21 * b.M12 + a.M22 * b.M22,
                a.M31 * b.M11 + a.M32 * b.M21 + b.M31,
                a.M31 * b.M12 + a.M32 * b.M22 + b.M32
            );
        }
    }

    public struct DataRectangle
    {
        public IntPtr DataPointer;
        public int Pitch;
    }
}

namespace SharpDX.DirectWrite
{
    public enum TextAlignment { Leading, Trailing, Center, Justified }
    public enum ParagraphAlignment { Near, Far, Center }

    public sealed class Factory : IDisposable
    {
        public void Dispose() { }
    }

    public sealed class TextFormat : IDisposable
    {
        public TextFormat(string fontFamily = "Segoe UI", float fontSize = 10f, bool bold = false, bool italic = false)
        {
            FontFamily = fontFamily;
            FontSize = fontSize;
            Bold = bold;
            Italic = italic;
        }
        public string FontFamily { get; }
        public float FontSize { get; }
        public bool Bold { get; }
        public bool Italic { get; }
        public TextAlignment TextAlignment { get; set; }
        public ParagraphAlignment ParagraphAlignment { get; set; }
        public void Dispose() { }
    }

    public struct TextMetrics
    {
        public float Width;
        public float Height;
    }

    public sealed class TextLayout : IDisposable
    {
        public TextLayout(Factory factory, string text, TextFormat format, float maxWidth, float maxHeight)
        {
            Text = text ?? string.Empty;
            Format = format;
            MaxWidth = maxWidth;
            MaxHeight = maxHeight;
            var lines = Text.Split('\n');
            float lineHeight = (format?.FontSize ?? 10f) * 1.35f;
            int totalLines = 0;
            float maxLineW = 0f;
            foreach (var l in lines)
            {
                float w = l.Length * (format?.FontSize ?? 10f) * 0.56f;
                int wrapped = Math.Max(1, (int)Math.Ceiling(w / Math.Max(24f, maxWidth)));
                totalLines += wrapped;
                maxLineW = Math.Max(maxLineW, Math.Min(maxWidth, w));
            }
            Metrics = new TextMetrics
            {
                Width = maxLineW,
                Height = Math.Min(maxHeight, totalLines * lineHeight)
            };
        }
        public string Text { get; }
        public TextFormat Format { get; }
        public float MaxWidth { get; }
        public float MaxHeight { get; }
        public TextMetrics Metrics { get; }
        public void Dispose() { }
    }
}

namespace SharpDX.WIC
{
    public enum BitmapLockFlags { Read = 1, Write = 2 }
    public enum BitmapCreateCacheOption { NoCache, CacheOnDemand, CacheOnLoad }
    public static class PixelFormat
    {
        public static readonly Guid Format32bppPBGRA = new Guid("6fddc324-4e03-4bfe-b185-3d77768dc910");
    }

    public sealed class ImagingFactory : IDisposable
    {
        public void Dispose() { }
    }

    public sealed class BitmapLock : IDisposable
    {
        private readonly IntPtr _ptr;
        public BitmapLock(int width, int height)
        {
            int stride = width * 4;
            _ptr = Marshal.AllocHGlobal(stride * height);
            Data = new DataRectangle { DataPointer = _ptr, Pitch = stride };
            Stride = stride;
        }
        public DataRectangle Data { get; }
        public int Stride { get; }
        public void Dispose()
        {
            Marshal.FreeHGlobal(_ptr);
        }
    }

    public sealed class Bitmap : IDisposable
    {
        public Bitmap(ImagingFactory factory, int width, int height, Guid pixelFormat, BitmapCreateCacheOption option)
        {
            Width = width;
            Height = height;
        }
        public int Width { get; }
        public int Height { get; }
        public BitmapLock Lock(BitmapLockFlags flags) => new BitmapLock(Width, Height);
        public void Dispose() { }
    }
}

namespace SharpDX.Direct2D1
{
    public enum DashStyle { Solid, Dash, Dot, DashDot, DashDotDot, Custom }
    public enum AntialiasMode { PerPrimitive, Aliased }
    public enum FigureBegin { Filled, Hollow }
    public enum FigureEnd { Open, Closed }
    [Flags]
    public enum DrawTextOptions { None = 0, NoSnap = 1, Clip = 2 }

    public struct StrokeStyleProperties
    {
        public DashStyle DashStyle;
    }

    public sealed class StrokeStyle : IDisposable
    {
        public StrokeStyle(object factory, StrokeStyleProperties props)
        {
            DashStyle = props.DashStyle;
        }
        public DashStyle DashStyle { get; }
        public void Dispose() { }
    }

    public sealed class Factory : IDisposable
    {
        public void Dispose() { }
    }

    public struct RenderTargetProperties { }

    public abstract class Brush : IDisposable
    {
        public float Opacity { get; set; } = 1f;
        public virtual Color EffectiveColor => new Color(255, 255, 255, 255);
        public virtual void Dispose() { }
    }

    public sealed class SolidColorBrush : Brush
    {
        public SolidColorBrush(RenderTarget target, Color color) { Color = color; }
        public Color Color { get; }
        public override Color EffectiveColor
        {
            get
            {
                int a = Math.Clamp((int)Math.Round(Color.A * Opacity), 0, 255);
                return new Color(Color.R, Color.G, Color.B, (byte)a);
            }
        }
    }

    public struct GradientStop
    {
        public float Position;
        public Color4 Color;
    }

    public sealed class GradientStopCollection : IDisposable
    {
        public GradientStopCollection(RenderTarget target, GradientStop[] stops)
        {
            Stops = stops ?? Array.Empty<GradientStop>();
        }
        public GradientStop[] Stops { get; }
        public void Dispose() { }
    }

    public struct RadialGradientBrushProperties
    {
        public Vector2 Center;
        public Vector2 GradientOriginOffset;
        public float RadiusX;
        public float RadiusY;
    }

    public sealed class RadialGradientBrush : Brush
    {
        public RadialGradientBrush(RenderTarget target, RadialGradientBrushProperties props, GradientStopCollection stops)
        {
            Center = props.Center;
            RadiusX = props.RadiusX;
            RadiusY = props.RadiusY;
            Stops = stops;
        }
        public Vector2 Center { get; set; }
        public float RadiusX { get; set; }
        public float RadiusY { get; set; }
        public GradientStopCollection Stops { get; }
        public override Color EffectiveColor
        {
            get
            {
                if (Stops?.Stops != null && Stops.Stops.Length > 0)
                {
                    var c = Stops.Stops[0].Color;
                    return new Color(
                        Math.Clamp((int)Math.Round(c.Red * 255), 0, 255),
                        Math.Clamp((int)Math.Round(c.Green * 255), 0, 255),
                        Math.Clamp((int)Math.Round(c.Blue * 255), 0, 255),
                        Math.Clamp((int)Math.Round(c.Alpha * 255 * Opacity), 0, 255));
                }
                return base.EffectiveColor;
            }
        }
    }

    public readonly struct Ellipse
    {
        public Ellipse(Vector2 center, float radiusX, float radiusY)
        { Center = center; RadiusX = radiusX; RadiusY = radiusY; }
        public readonly Vector2 Center;
        public readonly float RadiusX, RadiusY;
    }

    public struct RoundedRectangle
    {
        public RectangleF Rect;
        public float RadiusX, RadiusY;
    }

    public class GeometrySink : IDisposable
    {
        internal readonly List<Vector2[]> Figures = new List<Vector2[]>();
        private List<Vector2> _current;
        public virtual void BeginFigure(Vector2 startPoint, FigureBegin figureBegin)
        {
            _current = new List<Vector2> { startPoint };
        }
        public virtual void AddLine(Vector2 point) => _current?.Add(point);
        public virtual void EndFigure(FigureEnd figureEnd)
        {
            if (_current != null)
            {
                Figures.Add(_current.ToArray());
                _current = null;
            }
        }
        public void Close() { }
        public void Dispose() { }
    }

    public sealed class PathGeometry : IDisposable
    {
        public PathGeometry(object factory) { }
        internal readonly List<Vector2[]> Figures = new List<Vector2[]>();
        public GeometrySink Open()
        {
            return new ProxySink(this);
        }
        private sealed class ProxySink : GeometrySink
        {
            private readonly PathGeometry _owner;
            public ProxySink(PathGeometry owner) { _owner = owner; }
            public override void EndFigure(FigureEnd figureEnd)
            {
                base.EndFigure(figureEnd);
                _owner.Figures.Clear();
                _owner.Figures.AddRange(Figures);
            }
        }
        public void Dispose() { }
    }

    public sealed class RenderCommand
    {
        public string Kind { get; set; }
        public float X { get; set; }
        public float Y { get; set; }
        public float X2 { get; set; }
        public float Y2 { get; set; }
        public float W { get; set; }
        public float H { get; set; }
        public float RadiusX { get; set; }
        public float RadiusY { get; set; }
        public float StrokeWidth { get; set; }
        public string DashStyle { get; set; }
        public byte R { get; set; }
        public byte G { get; set; }
        public byte B { get; set; }
        public byte A { get; set; }
        public string Text { get; set; }
        public string Align { get; set; }
        public float FontSize { get; set; }
        public float[] Points { get; set; }
    }

    public class RenderTarget : IDisposable
    {
        public object Factory => this;
        public Matrix3x2 Transform { get; set; } = Matrix3x2.Identity;
        public void PushAxisAlignedClip(RectangleF clipRect, AntialiasMode antialiasMode) { }
        public void PopAxisAlignedClip() { }
        public bool RecordCommands { get; set; } = true;
        public readonly List<RenderCommand> Commands = new List<RenderCommand>();

        private (float x, float y) Apply(float x, float y)
        {
            var t = Transform;
            return (x * t.M11 + y * t.M21 + t.M31, x * t.M12 + y * t.M22 + t.M32);
        }

        private static (byte r, byte g, byte b, byte a) ColorOf(Brush brush)
        {
            if (brush == null) return (255, 255, 255, 255);
            var c = brush.EffectiveColor;
            return (c.R, c.G, c.B, c.A);
        }

        public void FillRectangle(RectangleF rect, Brush brush)
        {
            if (!RecordCommands) return;
            var (x, y) = Apply(rect.X, rect.Y);
            var (r, g, b, a) = ColorOf(brush);
            Commands.Add(new RenderCommand { Kind = "fillRect", X = x, Y = y, W = rect.Width, H = rect.Height, R = r, G = g, B = b, A = a });
        }

        public void DrawRectangle(RectangleF rect, Brush brush, float strokeWidth = 1f)
        {
            if (!RecordCommands) return;
            var (x, y) = Apply(rect.X, rect.Y);
            var (r, g, b, a) = ColorOf(brush);
            Commands.Add(new RenderCommand { Kind = "drawRect", X = x, Y = y, W = rect.Width, H = rect.Height, StrokeWidth = strokeWidth, R = r, G = g, B = b, A = a });
        }

        public void FillRoundedRectangle(RoundedRectangle rect, Brush brush)
        {
            if (!RecordCommands) return;
            var (x, y) = Apply(rect.Rect.X, rect.Rect.Y);
            var (r, g, b, a) = ColorOf(brush);
            Commands.Add(new RenderCommand { Kind = "fillRoundRect", X = x, Y = y, W = rect.Rect.Width, H = rect.Rect.Height, RadiusX = rect.RadiusX, RadiusY = rect.RadiusY, R = r, G = g, B = b, A = a });
        }

        public void DrawRoundedRectangle(RoundedRectangle rect, Brush brush, float strokeWidth = 1f)
        {
            if (!RecordCommands) return;
            var (x, y) = Apply(rect.Rect.X, rect.Rect.Y);
            var (r, g, b, a) = ColorOf(brush);
            Commands.Add(new RenderCommand { Kind = "drawRoundRect", X = x, Y = y, W = rect.Rect.Width, H = rect.Rect.Height, RadiusX = rect.RadiusX, RadiusY = rect.RadiusY, StrokeWidth = strokeWidth, R = r, G = g, B = b, A = a });
        }

        public void DrawLine(Vector2 p0, Vector2 p1, Brush brush, float strokeWidth = 1f, StrokeStyle strokeStyle = null)
        {
            if (!RecordCommands) return;
            var (x1, y1) = Apply(p0.X, p0.Y);
            var (x2, y2) = Apply(p1.X, p1.Y);
            var (r, g, b, a) = ColorOf(brush);
            Commands.Add(new RenderCommand { Kind = "line", X = x1, Y = y1, X2 = x2, Y2 = y2, StrokeWidth = strokeWidth, DashStyle = strokeStyle?.DashStyle.ToString(), R = r, G = g, B = b, A = a });
        }

        public void FillEllipse(Ellipse ellipse, Brush brush)
        {
            if (!RecordCommands) return;
            var (x, y) = Apply(ellipse.Center.X, ellipse.Center.Y);
            var (r, g, b, a) = ColorOf(brush);
            Commands.Add(new RenderCommand { Kind = "fillEllipse", X = x, Y = y, RadiusX = ellipse.RadiusX, RadiusY = ellipse.RadiusY, R = r, G = g, B = b, A = a });
        }

        public void DrawEllipse(Ellipse ellipse, Brush brush, float strokeWidth = 1f)
        {
            if (!RecordCommands) return;
            var (x, y) = Apply(ellipse.Center.X, ellipse.Center.Y);
            var (r, g, b, a) = ColorOf(brush);
            Commands.Add(new RenderCommand { Kind = "drawEllipse", X = x, Y = y, RadiusX = ellipse.RadiusX, RadiusY = ellipse.RadiusY, StrokeWidth = strokeWidth, R = r, G = g, B = b, A = a });
        }

        public void FillGeometry(PathGeometry geo, Brush brush)
        {
            if (!RecordCommands || geo == null) return;
            var (r, g, b, a) = ColorOf(brush);
            foreach (var fig in geo.Figures)
            {
                var pts = new float[fig.Length * 2];
                for (int i = 0; i < fig.Length; i++)
                {
                    var (px, py) = Apply(fig[i].X, fig[i].Y);
                    pts[i * 2] = px; pts[i * 2 + 1] = py;
                }
                Commands.Add(new RenderCommand { Kind = "fillPoly", Points = pts, R = r, G = g, B = b, A = a });
            }
        }

        public void DrawGeometry(PathGeometry geo, Brush brush, float strokeWidth = 1f)
        {
            if (!RecordCommands || geo == null) return;
            var (r, g, b, a) = ColorOf(brush);
            foreach (var fig in geo.Figures)
            {
                var pts = new float[fig.Length * 2];
                for (int i = 0; i < fig.Length; i++)
                {
                    var (px, py) = Apply(fig[i].X, fig[i].Y);
                    pts[i * 2] = px; pts[i * 2 + 1] = py;
                }
                Commands.Add(new RenderCommand { Kind = "drawPoly", Points = pts, StrokeWidth = strokeWidth, R = r, G = g, B = b, A = a });
            }
        }

        public void DrawText(string text, SharpDX.DirectWrite.TextFormat format, RectangleF layoutRect, Brush brush, DrawTextOptions options = DrawTextOptions.None)
        {
            if (!RecordCommands || string.IsNullOrEmpty(text)) return;
            var (x, y) = Apply(layoutRect.X, layoutRect.Y);
            var (r, g, b, a) = ColorOf(brush);
            Commands.Add(new RenderCommand
            {
                Kind = "text", X = x, Y = y, W = layoutRect.Width, H = layoutRect.Height,
                Text = text, Align = format?.TextAlignment.ToString() ?? "Leading",
                FontSize = format?.FontSize ?? 9f, R = r, G = g, B = b, A = a
            });
        }

        public void DrawTextLayout(Vector2 origin, SharpDX.DirectWrite.TextLayout layout, Brush brush, DrawTextOptions options = DrawTextOptions.None)
        {
            if (!RecordCommands || layout == null || string.IsNullOrEmpty(layout.Text)) return;
            var (x, y) = Apply(origin.X, origin.Y);
            var (r, g, b, a) = ColorOf(brush);
            Commands.Add(new RenderCommand
            {
                Kind = "text", X = x, Y = y, W = layout.MaxWidth, H = layout.MaxHeight,
                Text = layout.Text, Align = layout.Format?.TextAlignment.ToString() ?? "Leading",
                FontSize = layout.Format?.FontSize ?? 9f, R = r, G = g, B = b, A = a
            });
        }

        public void Dispose() { }
    }

    public sealed class WicRenderTarget : RenderTarget
    {
        public WicRenderTarget(Factory factory, SharpDX.WIC.Bitmap bitmap, RenderTargetProperties props) { }
        public void BeginDraw() => Commands.Clear();
        public void EndDraw() { }
        public void Clear(Color4 color) { }
    }
}
