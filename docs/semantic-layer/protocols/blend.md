# Blend pool events in plain terms

Blend is a lending pool. It keeps two things apart: lending to earn interest
("supply") and locking tokens as security so you can borrow ("collateral").

Every event names the token and the address whose position changed, and carries
two amounts. The second amount is in Blend's receipt units: **bTokens** track
what you have put in, **dTokens** track what you owe.

| Event | What the person did | What they got back | The two amounts | Real example |
|---|---|---|---|---|
| `supply` | Lent tokens to the pool. | bTokens that grow in value as interest builds up. | tokens put in, bTokens created ([source][supply]) | [transaction](https://stellar.expert/explorer/public/tx/975ea8074f1d374e98ecce6cb14c16e4159dcd9d091e9fe42f920713f4bcdd13) |
| `withdraw` | Took lent tokens back. | The tokens, including interest earned. | tokens paid out, bTokens destroyed ([source][withdraw]) | [transaction](https://stellar.expert/explorer/public/tx/1f3a663426041b4619f50db2afd89b4cabb90fc4c591fbb0213dd6c6e72fea90) |
| `supply_collateral` | Lent tokens and marked them as security for borrowing. | bTokens, and the ability to borrow against them. | tokens put in, bTokens created ([source][supply_collateral]) | [transaction](https://stellar.expert/explorer/public/tx/21dc822108b23b7104a3afdfb58dfe58d986c987f8ff992e80e71718d05fb9cf) |
| `withdraw_collateral` | Took security tokens back. | The tokens. | tokens paid out, bTokens destroyed ([source][withdraw_collateral]) | [transaction](https://stellar.expert/explorer/public/tx/0edd97cc5a14a2e7053a4295b9eb3226f000541afad7b6a204cd2f907c9f0f01) |
| `borrow` | Took a loan. | The borrowed tokens, and a debt recorded in dTokens. | tokens paid out, dTokens created ([source][borrow]) | none seen in the scanned week |
| `repay` | Paid back a loan. | A smaller debt. | tokens paid in, dTokens destroyed ([source][repay]) | [transaction](https://stellar.expert/explorer/public/tx/c9c3d8eb054c3780c32fb6cbd9c83f37da7b01181358e42dabf655ddf4043407) |

In the `supply` example the lender is another protocol: the DeFindex Blend
strategy takes money from a DeFindex vault and lends it into this Blend pool.

Liquidations and auctions are not covered on this page.

[supply]: https://github.com/blend-capital/blend-contracts-v2/blob/0bf9b74d22affa230554c0422d29936011c61e75/pool/src/events.rs#L187
[withdraw]: https://github.com/blend-capital/blend-contracts-v2/blob/0bf9b74d22affa230554c0422d29936011c61e75/pool/src/events.rs#L208
[supply_collateral]: https://github.com/blend-capital/blend-contracts-v2/blob/0bf9b74d22affa230554c0422d29936011c61e75/pool/src/events.rs#L229
[withdraw_collateral]: https://github.com/blend-capital/blend-contracts-v2/blob/0bf9b74d22affa230554c0422d29936011c61e75/pool/src/events.rs#L250
[borrow]: https://github.com/blend-capital/blend-contracts-v2/blob/0bf9b74d22affa230554c0422d29936011c61e75/pool/src/events.rs#L265
[repay]: https://github.com/blend-capital/blend-contracts-v2/blob/0bf9b74d22affa230554c0422d29936011c61e75/pool/src/events.rs#L280
