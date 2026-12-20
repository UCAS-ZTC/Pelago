// Pelago's three sails in a layered coastal scene. All geometry is drawn in
// logical pixels. The horizon stays fixed while the boat follows the swell.
using System;
using System.Drawing;
using System.Drawing.Drawing2D;

internal static class Seascape
{
    const int W = 600, H = 213, Horizon = 156;
    static Color C(int rgb, int alpha = 255)
    {
        return Color.FromArgb(alpha, (rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255);
    }

    static void Fill(Graphics g, int rgb, params PointF[] points)
    {
        using (var brush = new SolidBrush(C(rgb))) g.FillPolygon(brush, points);
    }

    static PointF P(double x, double y) { return new PointF((float)x, (float)y); }

    static void Glow(Graphics g, float x, float y, float radius, Color color)
    {
        using (var path = new GraphicsPath())
        {
            path.AddEllipse(x - radius, y - radius, radius * 2, radius * 2);
            using (var brush = new PathGradientBrush(path))
            {
                brush.CenterColor = color;
                brush.SurroundColors = new[] { Color.Transparent };
                g.FillPath(brush, path);
            }
        }
    }

    static void Sail(Graphics g, int start, int end, PointF apex, PointF a, PointF b, PointF foot,
        PointF c, PointF d, PointF tip, PointF e, PointF f)
    {
        using (var path = new GraphicsPath())
        {
            path.AddBezier(apex, a, b, foot);
            path.AddBezier(foot, c, d, tip);
            path.AddBezier(tip, e, f, apex);
            using (var brush = new LinearGradientBrush(path.GetBounds(), C(start), C(end), 35f)) g.FillPath(brush, path);
            using (var rim = new Pen(C(0xffffff, 100), 0.8f)) g.DrawBezier(rim, apex, a, b, foot);
        }
    }

    static void Boat(Graphics g, double t)
    {
        var save = g.Save();
        g.TranslateTransform(282 + 4 * (float)Math.Sin(t * 0.95), 181 + (float)(2.6 * Math.Sin(t * 1.5)));
        g.RotateTransform((float)(1.4 * Math.Sin(1.5 * t + 0.8)));
        double billow = 2 * Math.Sin(t * 1.9);
        using (var mast = new Pen(C(0xd8fff8, 190), 1.3f)) g.DrawLine(mast, 0, -134, 0, -6);
        Fill(g, 0xfac990, P(0,-134), P(-23,-130 + billow), P(0,-126));
        Sail(g, 0x2d83bd, 0x0e4b81, P(-36,-91), P(-43,-57), P(-61,-32), P(-83,-23),
            P(-60,-27), P(-47,-25), P(-36,-21), P(-32,-37), P(-33,-69));
        Sail(g, 0x98fff1, 0x06a7ac, P(-5,-119), P(-21,-84), P(-40 + billow,-45), P(-72,-17),
            P(-39,-23), P(-19,-22), P(-5,-15), P(-13,-49), P(-9,-90));
        Sail(g, 0xffffff, 0xc3f2ea, P(4,-124), P(27,-96), P(57 + billow,-48), P(67,-19),
            P(45,-24), P(23,-21), P(4,-13), P(11,-48), P(7,-95));
        Sail(g, 0xe7fcff, 0x77b9d5, P(12,-118), P(43,-88), P(76,-45), P(90,-21),
            P(82,-22), P(77,-21), P(70,-19), P(62,-44), P(43,-81));
        Fill(g, 0xe6fbf4, P(-68,-11), P(-3,-9), P(92,-14), P(70,-2), P(-45,0));
        Fill(g, 0x0c3455, P(-65,-8), P(-3,-6), P(85,-10), P(68,0), P(-42,2));
        Fill(g, 0xffce89, P(-42,-12), P(-15,-12), P(-18,-16), P(-36,-16));
        g.Restore(save);
    }

    static void Coast(Graphics g, double t)
    {
        Fill(g, 0x598ea7, P(0,125), P(98,136), P(142,128), P(185,143), P(234,156), P(0,158));
        Fill(g, 0x578aa0, P(346,158), P(400,146), P(461,150), P(518,125), P(564,122), P(601,93), P(601,160));
        Fill(g, 0x286581, P(0,104), P(37,122), P(63,126), P(103,146), P(135,143), P(179,158), P(0,158));
        Fill(g, 0x143b5a, P(0,131), P(36,138), P(63,151), P(80,152), P(108,158), P(0,159));
        Fill(g, 0x133d5a, P(454,158), P(493,144), P(520,139), P(542,142), P(578,127), P(600,116), P(600,159));
        Fill(g, 0xf1e8cf, P(506,143), P(510,109), P(517,109), P(520,141));
        Fill(g, 0x49637b, P(514,110), P(517,110), P(520,141), P(515,142));
        Fill(g, 0x112e4b, P(506,111), P(521,111), P(519,114), P(507,114));
        Fill(g, 0x183448, P(506,104), P(513,98), P(521,104));
        using (var brush = new SolidBrush(C(0xffedbb))) g.FillRectangle(brush, 510, 104, 7, 6);
        double y = 96 + 10 * Math.Sin(t * 0.75);
        using (var beam = new LinearGradientBrush(new Point(384, 0), new Point(514, 0), C(0xffefc4,0), C(0xffefc4,130)))
            g.FillPolygon(beam, new[] { P(513,106), P(385,y-15), P(385,y+16), P(513,109) });
        Glow(g, 513, 107, 16, C(0xffdf98, 200));
    }

    internal static void Draw(Graphics g, double t)
    {
        var save = g.Save();
        g.SetClip(new Rectangle(0, 0, W, H));
        using (var sky = new LinearGradientBrush(new Rectangle(0,0,W,Horizon+3), C(0x0b1c37), C(0x88cbd3), 90f))
        {
            sky.InterpolationColors = new ColorBlend {
                Colors = new[] { C(0x091930), C(0x174367), C(0x4387a4), C(0x93d8d5) },
                Positions = new[] { 0f, 0.44f, 0.78f, 1f }
            };
            g.FillRectangle(sky, 0, 0, W, Horizon+2);
        }
        for (int i = 0; i < 59; i++)
        {
            int x = (i*227+33)%W, y = (i*53+19)%107;
            if ((x < 210 || x > 530) && y < 56) continue;
            float r = i%7 == 0 ? 2.2f : 1.25f;
            using (var dot = new SolidBrush(C(0xe8ffff, (int)(144 + 65 * Math.Sin(t * 1.2+i))))) g.FillEllipse(dot, x, y, r, r);
        }
        Glow(g, 434, 99, 124, C(0xffd59b, 110));
        Glow(g, 434, 99, 59, C(0xffebbf, 117));
        using (var moon = new LinearGradientBrush(new Point(0,76), new Point(0,125), C(0xfffdeb), C(0xffd69d)))
            g.FillEllipse(moon, 412, 77, 44, 44);
        using (var cloud = new Pen(C(0xf7fbfa, 80), 1.3f))
        {
            for (int i = 0; i < 8; i++)
            {
                float x = (float)((i*73+22)%W + Math.Sin(t*0.2+i)*8);
                int y = 104 + i*7%40;
                g.DrawLine(cloud, x, y, x+35+i*3, y);
            }
        }
        using (var wing = new Pen(C(0xdaf6f6,226), 1.3f))
        {
            for (int i = 0; i < 3; i++)
            {
                float x = 119 + i*31 + (float)Math.Sin(t*0.38)*15;
                float y = 79 - (i==1 ? 13 : i*2) + (float)Math.Cos(t*0.78+i)*4;
                float dy = (float)(3.5 + Math.Sin(t*3+i)*1.6);
                g.DrawBezier(wing, x-7,y-dy, x-4,y-dy, x-2,y-3,x,y);
                g.DrawBezier(wing, x,y,x+3,y-3,x+5,y-dy,x+9,y-dy);
            }
        }
        Coast(g,t);
        using (var water = new LinearGradientBrush(new Point(0,Horizon), new Point(0,H+2), C(0x4cafbb), C(0x102e50)))
            g.FillRectangle(water, 0, Horizon, W, H-Horizon);
        for (int i=0; i<76; i++)
        {
            float y = Horizon + 1 + i*0.76f;
            float x = 432 + (float)(Math.Sin(7*i)*i*0.47 + 4*Math.Sin(t*1.4+i));
            using (var pen = new Pen(C(0xffeab0, 190-i*2), 1.2f))
                g.DrawLine(pen,x-6-i%14,y,x+7+i%9,y);
        }
        Boat(g,t);
        for (int k=0; k<4; k++)
        {
            var points = new PointF[64];
            for(int j=0;j<=60;j++)
            {
                double y=181+k*9 + (3+k)*Math.Sin(j*0.35+t*(1.5-k*0.19)+k*2)+3*Math.Sin(j*0.12-t*0.6+k);
                points[j] = P(j*10,y);
            }
            points[61]=P(W,H+8); points[62]=P(0,H+8); points[63]=points[0];
            Fill(g, new[] { 0x158b9c, 0x096178, 0x124665, 0x102e50 }[k],points);
            using (var pen = new Pen(C(0xbffff4,k==0 ? 193 : 65),1.2f))
                for (int j=0;j<60;j++) if ((j+2*k)%9<6) g.DrawLine(pen,points[j],points[j+1]);
        }
        g.Restore(save);
    }
}
