import { GITHUB_REPO } from "./links";

export interface CommunitySpecSummary {
  readonly name: string;
  readonly network: string;
}

/**
 * Static index of verified community schemas in `packages/abi-registry/specs/community/`.
 * Committed as TypeScript (no runtime `fs` read) because dynamic routes run in serverless
 * environments where files outside `apps/web` are not traced. Kept in sync by
 * `apps/web/test/communitySpecs.test.ts`.
 */
export const COMMUNITY_SPECS: Readonly<Record<string, CommunitySpecSummary>> = {
  CA4HEQTL2WPEUYKYKCDOHCDNIV4QHNJ7EL4J4NQ6VADP7SYHVRYZ7AW2: {
    name: "Soroswap Factory",
    network: "mainnet",
  },
  CA526Y2NQWGWVVQ7RFFPGAZMU66PSYJ3UC2MTVAV4ZU7OM5BOPHDXUSG: {
    name: "RedStone MultiFeed Adapter",
    network: "mainnet",
  },
  CA54LVHMAY7HGLMVPN4W72XJB4OGKVZBZX26FWN6JD4P3HJFWQUQEHJO: {
    name: "Sentora Pre-Deposit Vault (XLM)",
    network: "mainnet",
  },
  CACMENFFJPJMSDAJQLX4R7K3SFZIW2LJSE3R2UMLGSWHFHS353FVXAZV: {
    name: "Circle CCTP MessageTransmitter",
    network: "mainnet",
  },
  CACZ3GBAKUPIAFRILUFO27J5RUH5GJ2VSJ46LP6GJYSKGDRTQ5MS3HCH: {
    name: "Pyth Pro Verifier",
    network: "mainnet",
  },
  CAE2G5Z77UP7GYPYGFOWFGW7C7J6I4YP2AFGSADRKQY62SYUFLPNFTXL: {
    name: "Circle CCTP TokenMessengerMinter",
    network: "mainnet",
  },
  CAF3UJ45ZQJP6USFUIMVMGOUETUTXEC35R2247VJYIVQBGKTKBZKNBJ3: {
    name: "Phoenix Stake (XLM/USDC)",
    network: "mainnet",
  },
  CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN: {
    name: "Reflector External CEX/DEX Oracle",
    network: "mainnet",
  },
  CAG5LRYQ5JVEUI5TEID72EYOVX44TTUJT5BQR2J6J77FH65PCCFAJDDH: {
    name: "Soroswap Router",
    network: "mainnet",
  },
  CAJJZSGMMM3PD7N33TAPHGBUGTB43OC73HVIK2L2G6BNGGGYOSSYBXBD: {
    name: "Blend Pool (v2)",
    network: "mainnet",
  },
  CALFCZ4TY2CLHDHNJWCZX6JKYGUPV7P3GNQ3UVABXNE5JCV2E774APUM: {
    name: "Upshift Sentora USDC Vault",
    network: "mainnet",
  },
  CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M: {
    name: "Reflector Stellar Pubnet Price Oracle",
    network: "mainnet",
  },
  CAM7DY53G63XA4AJRS24Z6VFYAFSSF76C3RZ45BE5YU3FQS5255OOABP: {
    name: "Soroswap Pair (XLM/USDC)",
    network: "mainnet",
  },
  CAO3AGAMZVRMHITL36EJ2VZQWKYRPWMQAPDQD5YEOF3GIF7T44U4JAL3: {
    name: "Blend Backstop",
    network: "mainnet",
  },
  CAOTMWRKNMV5GWSVOMWCTCM5ZZFEQFUSWNLCZXA2KAXD4YG5A4DIPNFT: {
    name: "Allbridge Core Pool (USDC)",
    network: "mainnet",
  },
  CAS3FL6TLZKDGGSISDBWGGPXT3NRR4DYTZD7YOD3HMYO6LTJUVGRVEAM: {
    name: "Comet BLND:USDC Pool",
    network: "mainnet",
  },
  CAUCMIN5KSXEVZ7NMXR3LZATGD5EFIEUI5XWTFLYRO2R5OTXI22WE5JX: {
    name: "XOXNO Lending Controller",
    network: "mainnet",
  },
  CAWCSG77AY2W24QZ6ZXLHZU4UXEFHZBM6EI4A4IF7JB5CTY4XND3TI6C: {
    name: "XOXNO Lending Position NFT",
    network: "mainnet",
  },
  CAYP3UWLJM7ZPTUKL6R6BFGTRWLZ46LRKOXTERI2K6BIJAWGYY62TXTO: {
    name: "Soroswap Aggregator",
    network: "mainnet",
  },
  CB4SVAWJA6TSRNOJZ7W2AWFW46D5VR4ZMFZKDIKXEINZCZEGZCJZCKMI: {
    name: "Phoenix Factory",
    network: "mainnet",
  },
  CB6XEPVIX4GGQC7M7WU3JI4VCJEDH43SCIWZY6265S3LMZQGOXDUTGX5: {
    name: "Templar Protocol ERC-4626 Vault Proxy",
    network: "mainnet",
  },
  CBDBMIOFHGWUFRYH3D3STI2DHBOWGDDBCRKQEUB4RGQEBVG74SEED6C6: {
    name: "Axelar Interchain Token Service",
    network: "mainnet",
  },
  CBGUF2G2Q7HCVCWYISDXBHPVBGMYNXA7PG2VET66YBZX6IKOOV27NSMV: {
    name: "XOXNO Lending Price Aggregator",
    network: "mainnet",
  },
  CBH7TKSKKYF2AXSMRUCM5RATSB22PVZPBVWN6ZDCHCH37TKR3DKE4XAA: {
    name: "Templar Curated Vault Runtime (tBizUSDC-CORE)",
    network: "mainnet",
  },
  CBHCRSVX3ZZ7EGTSYMKPEFGZNWRVCSESQR3UABET4MIW52N4EVU6BIZX: {
    name: "Phoenix XYK Pool",
    network: "mainnet",
  },
  CBI7UCH5KGSVQRO5H4SUCZUTZABCITZLRHQQZTWL2TK4RZ72TAR6IHRV: {
    name: "Centrifuge deJTRSY",
    network: "mainnet",
  },
  CBIJBDNZNF4X35BJ4FFZWCDBSCKOP5NB4PLG4SNENRMLAPYG4P5FM6VN: {
    name: "Solv Protocol SolvBTC Token",
    network: "mainnet",
  },
  CBKGPWGKSKZF52CFHMTRR23TBWTPMRDIYZ4O2P5VS65BMHYH4DXMCJZC: {
    name: "Reflector Fiat FX Oracle",
    network: "mainnet",
  },
  CBLEPHLNPTCW3DY2NF5BYCZVECIP2K6YWBA3JDTU3HMQV6AKXB5GKTXA: {
    name: "RedStone Price Feed (BTC/USD)",
    network: "mainnet",
  },
  CBMGLKUQZVSAIL5CPDDAWSUY7MAKXISHMOZEVLMBUWBMFGHRJSR4WYRF: {
    name: "RedStone SEP-40 Price Oracle",
    network: "mainnet",
  },
  CBNKCU3HGFKHFOF7JTGXQCNKE3G3DXS5RDBQUKQMIIECYKXPIOUGB2S3: {
    name: "DeFindex Vault",
    network: "mainnet",
  },
  CBOWOLFSDM5PZXNFIVDMP5NZ7U2GSIHED6H6R446QOHF266XINKUMMF6: {
    name: "USDT0 OFT (LayerZero)",
    network: "mainnet",
  },
  CBQ6GW7QCFFE252QEVENUNG45KYHHBRO4IZIWFJOXEFANHPQUXX5NFWV: {
    name: "Allbridge Core Bridge",
    network: "mainnet",
  },
  CBQDHNBFBZYE4MKPWBSJOPIYLW4SFSXAXUTSXJN76GNKYVYPCKWC6QUK: {
    name: "Aquarius AMM Router",
    network: "mainnet",
  },
  CBXRNDQMAJFG4VUKMKFEMFS75UUXE2SPSNV4LEEFCSNBCN66PYRWBKXO: {
    name: "XOXNO Lending Central Pool",
    network: "mainnet",
  },
  CC44PEQW7HSEPKAZ5ZRPH2JS5M5KVJXCUBLJ2ZX4E3WCDKMNFILHC2AD: {
    name: "XOXNO Lending Governance Timelock",
    network: "mainnet",
  },
  CCL2KTHYOVMNNOFDT7PEAHACUBYVFLRH2LYWVQB6IPMHHAVUBC7ZUUC2: {
    name: "Slender Lending Pool",
    network: "mainnet",
  },
  CCLZQDL5LY2DBPNNFBRKPSROGFGTT7Y7AI2SM6QUI3SUTTKA672X4PDF: {
    name: "Aquarius Stableswap Pool (USDC/USDx)",
    network: "mainnet",
  },
  CCLZRD4E72T7JCZCN3P7KNPYNXFYKQCL64ECLX7WP5GNVYPYJGU2IO2G: {
    name: "Phoenix Multihop",
    network: "mainnet",
  },
  CCOQM6S7ICIUWA225O5PSJWUBEMXGFSSW2PQFO6FP4DQEKMS5DASRGRR: {
    name: "Blend Emitter",
    network: "mainnet",
  },
  CCQLLRE5JBAWYCW3KTWOIWLMFDUOKROQVZNSALQMGOSXNW3ERUOWTZGK: {
    name: "LayerZero EndpointV2",
    network: "mainnet",
  },
  CCQXWMZVM3KRTXTUPTN53YHL272QGKF32L7XEDNZ2S6OSUFK3NFBGG5M: {
    name: "Band Protocol StandardReference",
    network: "mainnet",
  },
  CCUN4RXU5VNDHSF4S4RKV4ZJYMX2YWKOH6L4AKEKVNVDQ7HY5QIAO4UB: {
    name: "FxDAO Vaults",
    network: "mainnet",
  },
  CCVENFSVCBYDHVOACFZXMNNYVOZ3LKXPZYU5LUI4N7KTXOKRVYD7F3TR: {
    name: "XOXNO Swap Aggregator Router",
    network: "mainnet",
  },
  CCY2PXGMKNQHO7WNYXEWX76L2C5BH3JUW3RCATGUYKY7QQTRILBZIFWV: {
    name: "Aquarius Constant-Product Pool (XLM/AQUA)",
    network: "mainnet",
  },
  CD2KTWZ3S7BDDNPHJMUYYUDY5B7J4JL4GXVITLMUEPSE5BNTESUOM4LQ: {
    name: "Solv Protocol xSolvBTC NAV Oracle",
    network: "mainnet",
  },
  CD6VSKXB4HY2DWU7EP2PUIYTBJBJ36LDJXEZN4NSXFYF5YP37DDFX6NF: {
    name: "Axelar Gateway",
    network: "mainnet",
  },
  CDAFTSXPZFIVOXVP3FMZ6ARUHQZM3CICFSCQZPHFCZCXKPNWCX4HRDC2: {
    name: "Orbit CDP Treasury",
    network: "mainnet",
  },
  CDB2WMKQQNVZMEBY7Q7GZ5C7E7IAFSNMZ7GGVD6WKTCEWK7XOIAVZSAP: {
    name: "DeFindex Blend strategy",
    network: "mainnet",
  },
  CDCART6WRSM2K4CKOAOB5YKUVBSJ6KLOVS7ZEJHA4OAQ2FXX7JOHLXIP: {
    name: "FxDAO Locking Pool",
    network: "mainnet",
  },
  CDKFHFJIET3A73A2YN4KV7NSV32S6YGQMUFH3DNJXLBWL4SKEGVRNFKI: {
    name: "DeFindex Factory",
    network: "mainnet",
  },
  CDL74RF5BLYR2YBLCCI7F5FB6TPSCLKEJUBSD2RSVWZ4YHF3VMFAIGWA: {
    name: "KALE Farm contract",
    network: "mainnet",
  },
  CDQBHEUGLDHMSUHG4IH33RJBUTMNCZOT4JIAQR4WZFRDZW6DR6S32ZLZ: {
    name: "Chainlink Data Feeds Proxy",
    network: "mainnet",
  },
  CDSYOAVXFY7SM5S64IZPPPYB4GVGGLMQVFREPSQQEZVIWXX5R23G4QSU: {
    name: "Blend Pool Factory",
    network: "mainnet",
  },
  CDWB5P44ESHPS47F4USHICZ4O2IPKCBCRTDDWFXVZZDP7H43MTBQQQZO: {
    name: "Templar Protocol Blend Pool Adapter",
    network: "mainnet",
  },
};

export function getCommunitySpec(contractId: string): CommunitySpecSummary | null {
  return Object.prototype.hasOwnProperty.call(COMMUNITY_SPECS, contractId)
    ? COMMUNITY_SPECS[contractId]!
    : null;
}

export function communitySpecUrl(contractId: string): string {
  return `${GITHUB_REPO}/blob/main/packages/abi-registry/specs/community/${contractId}.json`;
}

export function communitySpecVerdictUrl(contractId: string): string {
  return `${GITHUB_REPO}/blob/main/packages/abi-registry/specs/community/${contractId}.verdict.json`;
}
