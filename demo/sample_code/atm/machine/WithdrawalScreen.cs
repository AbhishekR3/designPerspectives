using System.Threading.Tasks;

namespace Bank.Atm
{
    /// <summary>Withdrawal Screen: card, PIN, amount, money. The card comes back before the money does.</summary>
    public class WithdrawalScreen
    {
        private readonly CardCheck card;
        private readonly CashDispenser dispenser;
        private readonly ISwitch bank;

        public WithdrawalScreen(CardCheck card, CashDispenser dispenser, ISwitch bank)
        {
            this.card = card;
            this.dispenser = dispenser;
            this.bank = bank;
        }

        public async Task<string> Withdraw(string pin, int pounds)
        {
            if (!card.PinIsRight(pin)) return "The PIN is not right.";
            if (!dispenser.CanPay(pounds)) return "Please choose another amount.";
            if (!await bank.Approve(card.Number, pounds)) return "Your bank did not approve this withdrawal.";
            card.Return();
            dispenser.Pay(pounds);
            return "Please take your money.";
        }
    }

    public interface ISwitch
    {
        Task<bool> Approve(string card, int pounds);
    }
}
