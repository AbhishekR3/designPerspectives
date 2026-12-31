namespace Bank.Atm
{
    /// <summary>Cash Dispenser Driver: counts the notes, and knows which amounts it can still pay.</summary>
    public class CashDispenser
    {
        private int twenties;
        private int tens;

        public CashDispenser(int twenties, int tens)
        {
            this.twenties = twenties;
            this.tens = tens;
        }

        public bool CanPay(int pounds) => pounds > 0 && pounds % 10 == 0 && pounds <= twenties * 20 + tens * 10;

        public void Pay(int pounds)
        {
            var big = System.Math.Min(pounds / 20, twenties);
            twenties -= big;
            tens -= (pounds - big * 20) / 10;
        }
    }
}
