using System.Net.Http.Json;
using System.Threading.Tasks;
using Plugin.Fingerprint;
using Xamarin.Forms;

namespace Bank.Mobile
{
    /// <summary>Sign-in Screen: a fingerprint or face opens a kept session; without one the customer types a password.</summary>
    public partial class SignInScreen : ContentPage
    {
        private readonly ApiClient api;
        private readonly SecureStore store;

        public SignInScreen(ApiClient api, SecureStore store)
        {
            this.api = api;
            this.store = store;
        }

        public async Task<bool> SignInWithBiometrics()
        {
            if (await store.Session() == "") return false;
            var result = await CrossFingerprint.Current.AuthenticateAsync(new("Sign in", "Confirm that it is you"));
            return result.Authenticated;
        }

        public async Task<bool> SignInWithPassword(string username, string password)
        {
            var reply = await api.Post("/api/session", new { username, password });
            if (!reply.IsSuccessStatusCode) return false;
            await store.Keep((await reply.Content.ReadFromJsonAsync<SignInReply>()).Session);
            return true;
        }
    }

    public class SignInReply
    {
        public bool Ok { get; set; }
        public string Session { get; set; }
    }
}
