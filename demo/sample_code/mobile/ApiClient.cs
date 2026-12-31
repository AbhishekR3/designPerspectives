using System.Net.Http;
using System.Net.Http.Json;
using System.Threading.Tasks;

namespace Bank.Mobile
{
    /// <summary>API Client: calls the same API as the web app, with the session from the phone's secure storage.</summary>
    public class ApiClient
    {
        private readonly HttpClient http;
        private readonly SecureStore store;

        public ApiClient(HttpClient http, SecureStore store)
        {
            this.http = http;
            this.store = store;
        }

        public async Task<T> Get<T>(string path)
        {
            http.DefaultRequestHeaders.Remove("Authorization");
            http.DefaultRequestHeaders.Add("Authorization", await store.Session());
            return await http.GetFromJsonAsync<T>(path);
        }

        public async Task<HttpResponseMessage> Post(string path, object body)
        {
            http.DefaultRequestHeaders.Remove("Authorization");
            http.DefaultRequestHeaders.Add("Authorization", await store.Session());
            return await http.PostAsJsonAsync(path, body);
        }
    }
}
