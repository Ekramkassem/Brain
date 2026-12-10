namespace BrainLocal
{
    public sealed class VolumetricBar
    {
        private readonly long[] bid;
        private readonly long[] ask;
        private readonly long[] unclassified;
        private readonly long lowTick;
        private readonly double tickSize;

        public VolumetricBar(long unixMilliseconds, double open, double high, double low, double close,
            long totalVolume, long trades, long barDelta, long maxSeenDelta, long minSeenDelta,
            double tickSize, long[][] levels)
        {
            if (!(tickSize > 0) || high < low)
                throw new System.ArgumentException("Invalid volumetric price range.");
            Time = System.DateTimeOffset.FromUnixTimeMilliseconds(unixMilliseconds).UtcDateTime;
            Open = open;
            High = high;
            Low = low;
            Close = close;
            TotalVolume = totalVolume;
            Trades = trades;
            BarDelta = barDelta;
            MaxSeenDelta = maxSeenDelta;
            MinSeenDelta = minSeenDelta;
            this.tickSize = tickSize;
            lowTick = ToTick(low);
            var count = checked((int)(ToTick(high) - lowTick + 1));
            bid = new long[count];
            ask = new long[count];
            unclassified = new long[count];
            foreach (long[] level in levels)
            {
                var offset = checked((int)level[0]);
                bid[offset] = level[1];
                unclassified[offset] = level[2];
                ask[offset] = level[3];
            }
        }

        public System.DateTime Time { get; }
        public double Open { get; }
        public double High { get; }
        public double Low { get; }
        public double Close { get; }
        public long TotalVolume { get; }
        public long Trades { get; }
        public long BarDelta { get; }
        public long MaxSeenDelta { get; }
        public long MinSeenDelta { get; }
        public int LevelCount => bid.Length;

        private long ToTick(double price) =>
            (long)System.Math.Round(price / tickSize, System.MidpointRounding.AwayFromZero);

        private long VolumeAt(long[] side, double price)
        {
            long index = ToTick(price) - lowTick;
            return index < 0 || index >= side.Length ? 0 : side[(int)index];
        }

        public long GetBidVolumeForPrice(double price) => VolumeAt(bid, price);
        public long GetAskVolumeForPrice(double price) => VolumeAt(ask, price);
        public long GetTotalVolumeForPrice(double price) =>
            VolumeAt(bid, price) + VolumeAt(ask, price) + VolumeAt(unclassified, price);
    }
}
