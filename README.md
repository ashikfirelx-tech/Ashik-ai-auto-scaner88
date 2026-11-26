# ASHIK AI SCANNER Backend

## Included
- Express API for the supplied HTML frontend
- Live Binance spot candles for crypto pairs
- Rule-based RSI/SMA signal estimates
- Optional OpenAI vision endpoint for uploaded chart screenshots
- In-memory signal history and dashboard

## Deploy on Render
1. Upload these files to a GitHub repository.
2. Render Dashboard -> New -> Web Service -> connect the repository.
3. Build Command: `npm install`
4. Start Command: `npm start`
5. Deploy. Render assigns an HTTPS URL such as `https://your-service.onrender.com`.
6. Optional screenshot AI: Render service -> Environment -> add `OPENAI_API_KEY` with your own API key; optionally add `OPENAI_MODEL` (default `gpt-5.5`). Save and redeploy.

## Connect your HTML
Replace:
`const API_URL="https://YOUR-BACKEND-URL.com";`
with your actual Render URL, e.g.:
`const API_URL="https://your-service.onrender.com";`

## Important limitations
- Live market candles are implemented for Binance spot crypto pairs only.
- Forex, stocks, commodities, and indices return HTTP 501 until a suitable provider is integrated.
- `/api/analyze` requires an OpenAI API key. Keep the key ONLY in Render Environment Variables; never put it in browser HTML.
- Signal history is in memory and resets when the service restarts/redeploys. Add a database for persistent history.
- Signals are estimates for educational use, not financial advice or guaranteed predictions.
- The frontend's timeframe option `1H` must be changed to `1h` for Binance, or normalized by the backend. This backend accepts `1h`, while the supplied HTML sends `1H`; the server normalizes below in a follow-up fix if needed.
