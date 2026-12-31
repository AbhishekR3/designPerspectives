namespace Bank.Atm
{
    /// <summary>Card and PIN Check: the chip on the card compares the PIN, so it never leaves the machine.</summary>
    public class CardCheck
    {
        private readonly IChipReader chip;
        private int wrong;

        public CardCheck(IChipReader chip) => this.chip = chip;

        public string Number => chip.CardNumber;

        public bool PinIsRight(string pin)
        {
            if (chip.Verify(pin)) return true;
            if (++wrong == 3) chip.Keep();
            return false;
        }

        public void Return() => chip.Eject();
    }

    public interface IChipReader
    {
        string CardNumber { get; }
        bool Verify(string pin);
        void Keep();
        void Eject();
    }
}
