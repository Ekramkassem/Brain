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
        { X = x; Y = y; Width = width; Height = height; }
        public readonly float X, Y, Width, Height;
    }
    public readonly struct Color
    {
        public Color(int r, int g, int b, int a) { R = r; G = g; B = b; A = a; }
        public readonly int R, G, B, A;
    }
}

namespace SharpDX.Direct2D1
{
    public enum DashStyle { DashDot }
    public struct StrokeStyleProperties { public DashStyle DashStyle; }
    public sealed class StrokeStyle : System.IDisposable
    {
        public StrokeStyle(object factory, StrokeStyleProperties props) { }
        public void Dispose() { }
    }
    public sealed class SolidColorBrush : System.IDisposable
    {
        public SolidColorBrush(RenderTarget target, Color color) { Color = color; }
        public Color Color { get; }
        public void Dispose() { }
    }
    public readonly struct Ellipse
    {
        public Ellipse(Vector2 center, float radiusX, float radiusY)
        { Center = center; RadiusX = radiusX; RadiusY = radiusY; }
        public readonly Vector2 Center;
        public readonly float RadiusX, RadiusY;
    }
    public sealed class RenderTarget
    {
        public object Factory => this;
        public readonly System.Collections.Generic.List<object[]> Commands = new System.Collections.Generic.List<object[]>();
        private void Record(string shape, float x, float y, float dx, float dy, Color c)
        { Commands.Add(new object[] { shape, x, y, dx, dy, c.R, c.G, c.B, c.A }); }
        public void FillRectangle(RectangleF box, SolidColorBrush brush) =>
            Record("rect", box.X, box.Y, box.Width, box.Height, brush.Color);
        public void DrawLine(Vector2 start, Vector2 end, SolidColorBrush brush, float width, StrokeStyle stroke) =>
            Record("line", start.X, start.Y, end.X, end.Y, brush.Color);
        public void DrawEllipse(Ellipse ellipse, SolidColorBrush brush, float width) =>
            Record("ring", ellipse.Center.X, ellipse.Center.Y, ellipse.RadiusX, ellipse.RadiusY, brush.Color);
        public void FillEllipse(Ellipse ellipse, SolidColorBrush brush) =>
            Record("dot", ellipse.Center.X, ellipse.Center.Y, ellipse.RadiusX, ellipse.RadiusY, brush.Color);
    }
}
