using System;
using System.Threading.Tasks;
using Xamarin.Forms;

namespace Bank.Mobile
{
    /// <summary>Payment Screen: pays a saved payee. New payees are added in the web app only.</summary>
    public partial class PaymentScreen : ContentPage
    {
        private readonly ApiClient api;

        public PaymentScreen(ApiClient api) => this.api = api;

        public async Task<bool> Pay(string accountId, SavedPayee payee, int amountPence, string reference)
        {
            var reply = await api.Post("/api/payments", new
            {
                accountId,
                payeeSortCode = payee.SortCode,
                payeeAccount = payee.Account,
                amountPence,
                reference,
                idempotencyKey = Guid.NewGuid().ToString(),
            });
            return reply.IsSuccessStatusCode;
        }
    }

    public class SavedPayee
    {
        public string SortCode { get; set; }
        public string Account { get; set; }
    }
}
