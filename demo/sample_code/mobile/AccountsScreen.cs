using System.Collections.Generic;
using System.Threading.Tasks;
using Xamarin.Forms;

namespace Bank.Mobile
{
    /// <summary>Accounts Screen: the balances, with a pull-down to load them again.</summary>
    public partial class AccountsScreen : ContentPage
    {
        private readonly ApiClient api;

        public AccountsScreen(ApiClient api) => this.api = api;

        public async Task Refresh() => BindingContext = await api.Get<List<Account>>("/api/accounts");
    }

    public class Account
    {
        public string AccountId { get; set; }
        public string Name { get; set; }
        public decimal Available { get; set; }
    }
}
