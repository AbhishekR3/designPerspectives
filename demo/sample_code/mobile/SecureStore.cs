using System.Threading.Tasks;
using Xamarin.Essentials;

namespace Bank.Mobile
{
    /// <summary>Secure Storage: keeps the session in the phone's key chain, never in a file.</summary>
    public class SecureStore
    {
        private const string SessionEntry = "session";

        public Task Keep(string session) => SecureStorage.SetAsync(SessionEntry, session);

        public async Task<string> Session() => await SecureStorage.GetAsync(SessionEntry) ?? "";

        public void Forget() => SecureStorage.Remove(SessionEntry);
    }
}
