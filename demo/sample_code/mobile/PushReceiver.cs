using System.Collections.Generic;
using System.Threading.Tasks;
using Xamarin.Forms;

namespace Bank.Mobile
{
    /// <summary>Push Receiver: shows a notification, and opens the accounts when the customer taps it.</summary>
    public class PushReceiver
    {
        public string TextFor(IDictionary<string, string> message) =>
            message.TryGetValue("text", out var text) ? text : "There is news about your account.";

        public Task OnTapped() => Shell.Current.GoToAsync("//accounts");
    }
}
