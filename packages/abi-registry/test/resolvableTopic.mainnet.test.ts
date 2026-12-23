/**
 * Tests `resolvableTopicFromXdr()` against real mainnet Soroban event topics
 * covering every ScVal arm in its switch (symbol, string, address, u64, u32,
 * bytes, i128, vec, map) plus malformed base64 input.
 */
import { describe, expect, it } from "vitest";
import { resolvableTopicFromXdr } from "../src/taxonomyResolver.js";

describe("resolvableTopicFromXdr - real mainnet topics", () => {
  it("parses scvSymbol (Blend supply)", () => {
    // Contract: CAJJZSGMMM3PD7N33TAPHGBUGTB43OC73HVIK2L2G6BNGGGYOSSYBXBD
    // Tx: 9d960bff5f9dd5d28460c511a0387a5b6cdc32b5ddbc2f0149dc958a4e2f2d93
    const topic = "AAAADwAAAAZzdXBwbHkAAA==";
    expect(resolvableTopicFromXdr(topic)).toEqual({ kind: "symbol", symbol: "supply" });
  });

  it("parses scvString (SoroswapPair)", () => {
    // Contract: CAM7DY53G63XA4AJRS24Z6VFYAFSSF76C3RZ45BE5YU3FQS5255OOABP
    // Tx: 3de9b53a907eeebe0ac760dbfb30b435e43af9db74dc68fa2f6ad4625a73726d
    const topic = "AAAADgAAAAxTb3Jvc3dhcFBhaXI=";
    expect(resolvableTopicFromXdr(topic)).toEqual({ kind: "string", value: "SoroswapPair" });
  });

  it("parses scvAddress (Blend supply topic 1 - USDC SAC)", () => {
    // Contract: CAJJZSGMMM3PD7N33TAPHGBUGTB43OC73HVIK2L2G6BNGGGYOSSYBXBD
    // Tx: 9d960bff5f9dd5d28460c511a0387a5b6cdc32b5ddbc2f0149dc958a4e2f2d93
    const topic = "AAAAEgAAAAGt785ZruUpaPdgYdSUwlJbdWWfpClqZfSZ7ynlZHfklg==";
    expect(resolvableTopicFromXdr(topic)).toEqual({ kind: "value", type: "address" });
  });

  it("parses scvU64 (Reflector update timestamp)", () => {
    // Contract: CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M
    // Tx: 49b9c25bb6a9d9a0d233a6d1f1df7eeecffeb296b161eb4cde167c35cb269794
    const topic = "AAAABQAAAaKDCHfg";
    expect(resolvableTopicFromXdr(topic)).toEqual({ kind: "value", type: "u64" });
  });

  it("parses scvU32 (USDT0 OFT oft_sent dst_eid)", () => {
    // Contract: CBOWOLFSDM5PZXNFIVDMP5NZ7U2GSIHED6H6R446QOHF266XINKUMMF6
    // Tx: f948b8665b6ad811c5c4b299e31411f2fd46b813e49e3fb742d6ea54e81a560d
    const topic = "AAAAAwAAdZ4=";
    expect(resolvableTopicFromXdr(topic)).toEqual({ kind: "value", type: "u32" });
  });

  it("parses scvBytes (USDT0 OFT oft_received guid)", () => {
    // Contract: CBOWOLFSDM5PZXNFIVDMP5NZ7U2GSIHED6H6R446QOHF266XINKUMMF6
    // Tx: 9d710ac6ff6228cb83a66399ce96161752aa7937d10f7e957cbac6ed5d9afaca
    const topic = "AAAADQAAACB/vSvYBe0+gU+8JmoBpc/ufZFDI3EJaiPxIqW3nmexQw==";
    expect(resolvableTopicFromXdr(topic)).toEqual({ kind: "value", type: "bytes" });
  });

  it("parses scvI128 (Axelar ITS interchain_transfer_sent amount)", () => {
    // Contract: CBDBMIOFHGWUFRYH3D3STI2DHBOWGDDBCRKQEUB4RGQEBVG74SEED6C6
    // Tx: 3c77f132adf774d2791ccbcb77570dd2052323031037f22d564ef758999618ad
    const topic = "AAAACgAAAAAAAAAAAAAAGwwk1cY=";
    expect(resolvableTopicFromXdr(topic)).toEqual({ kind: "value", type: "i128" });
  });

  it("parses scvVec as untyped value (Aquarius router swap token pair)", () => {
    // Contract: CBQDHNBFBZYE4MKPWBSJOPIYLW4SFSXAXUTSXJN76GNKYVYPCKWC6QUK
    // Tx: 073962a61dd73d03e9007f0fc5f9ce163fa4edd95d8d43fd53305e0815dbf819
    const topic =
      "AAAAEAAAAAEAAAACAAAAEgAAAAEltPzYWa7C+mNIQ4xImzw8EMmLbSG+T9PLMMtolT75dwAAABIAAAABy5pWXcNXen6kap1BkccSTKg2tA2H9TG+J/MXKfh5Vxo=";
    expect(resolvableTopicFromXdr(topic)).toEqual({ kind: "value", type: undefined });
  });

  it("parses scvMap as untyped value (LayerZero EndpointV2 packet_verified origin)", () => {
    // Contract: CCQLLRE5JBAWYCW3KTWOIWLMFDUOKROQVZNSALQMGOSXNW3ERUOWTZGK
    // Tx: f82796d468d4b77ec548052d9635a2b45bb3d54dd7525c44eabff04f23869aca
    const topic =
      "AAAAEQAAAAEAAAADAAAADwAAAAVub25jZQAAAAAAAAUAAAAAAAAAYwAAAA8AAAAGc2VuZGVyAAAAAAANAAAAIAAAAAAAAAAAAAAAABTkobE79/lDyP98Uftg+pZKKY2SAAAADwAAAAdzcmNfZWlkAAAAAAMAAHWe";
    expect(resolvableTopicFromXdr(topic)).toEqual({ kind: "value", type: undefined });
  });

  it("returns untyped value without throwing on malformed base64", () => {
    expect(resolvableTopicFromXdr("!!!not-valid-xdr!!!")).toEqual({
      kind: "value",
      type: undefined,
    });
  });
});
