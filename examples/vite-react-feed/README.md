# vite-react-feed

`useStellarPayment` and `useStellarActivity` in a Vite app, with the SSE server they need.

```sh
pnpm --filter orbital-vite-react-feed dev
```

Open <http://localhost:5173/?address=G...> or paste an address into the box.
Settings are in `.env.example`.

A real testnet payment arriving:

![A 12.5 XLM testnet payment shown in the feed](docs/payment.png)

`server/app.ts` serves `GET /events/:address`. It has no authentication: add it
before exposing the server.
