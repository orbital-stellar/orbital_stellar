#![cfg(test)]

extern crate std;

use super::*;
use metered_demo::{Meter, MeteredDemo, MeteredDemoClient};
use soroban_sdk::{
    symbol_short,
    testutils::{storage::Persistent as _, Address as _, Deployer as _, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    vec, IntoVal, String, Val, Vec,
};
use toll_gate::{TollGate, TollGateClient};

const XLM: i128 = STROOPS_PER_XLM;
const PERIOD: u32 = 40 * DAY_IN_LEDGERS;
const LEAD: u32 = 7 * DAY_IN_LEDGERS;
const MAX_REWARD: i128 = XLM;

/// Two builds of real contracts, used as "before" and "after" an upgrade.
const CODE_A: &[u8] =
    include_bytes!("../../../../packages/abi-registry/test/fixtures/demo-emitter.wasm");
const CODE_B: &[u8] =
    include_bytes!("../../../../packages/abi-registry/test/fixtures/registry.wasm");

/// Holds a CAP-85 code reference that other contracts run.
#[contract]
struct CodeOwner;

#[contractimpl]
impl CodeOwner {
    pub fn set(env: Env, tag: String, code: BytesN<32>) {
        env.executable_refs().set(&tag, &code);
    }
}

struct Fixture<'a> {
    env: Env,
    tanks: RentTankClient<'a>,
    xlm: TokenClient<'a>,
    mint: StellarAssetClient<'a>,
    owner: CodeOwnerClient<'a>,
    /// Opens the tanks.
    dev: Address,
    tag: String,
    code_a: BytesN<32>,
    code_b: BytesN<32>,
}

impl Fixture<'_> {
    /// A contract running the owner's shared code, so tests can "upgrade" it
    /// the CAP-85 way: by changing the reference, not the contract.
    fn target(&self) -> Address {
        self.env
            .deployer()
            .with_address(
                Address::generate(&self.env),
                BytesN::from_array(&self.env, &[7; 32]),
            )
            .deploy_contract(
                soroban_sdk::ContractExecutable::ExternalRef(soroban_sdk::ContractExecutableRef {
                    owner: self.owner.address.clone(),
                    tag: self.tag.clone(),
                }),
                (),
            )
    }

    fn open(&self) -> u64 {
        self.tanks
            .open(&self.dev, &self.target(), &PERIOD, &MAX_REWARD, &0)
    }

    fn funder(&self, tank: u64, amount: i128) -> Address {
        let who = Address::generate(&self.env);
        self.mint.mint(&who, &amount);
        self.tanks.fund(&who, &tank, &amount);
        who
    }

    fn upgrade(&self) {
        self.owner.set(&self.tag, &self.code_b);
    }

    fn advance(&self, ledgers: u32) {
        let now = self.env.ledger().sequence();
        self.env.ledger().set_sequence_number(now + ledgers);
    }

    fn stranger(&self) -> Address {
        Address::generate(&self.env)
    }

    /// Everything the contract holds is accounted for by its tanks.
    fn assert_solvent(&self) {
        let owed: i128 = (0..self.tanks.count())
            .map(|id| self.tanks.tank(&id))
            .map(|t| t.balance + t.usage)
            .sum();
        let saved = self.tanks.savings(&self.dev);
        assert_eq!(self.xlm.balance(&self.tanks.address), owed + saved);
    }
}

fn setup<'a>() -> Fixture<'a> {
    let env = Env::default();
    env.mock_all_auths_allowing_non_root_auth();
    env.ledger().with_mut(|l| {
        l.sequence_number = 1_000;
        l.min_persistent_entry_ttl = 100 * DAY_IN_LEDGERS;
        l.max_entry_ttl = 180 * DAY_IN_LEDGERS;
    });
    let asset = env.register_stellar_asset_contract_v2(Address::generate(&env));
    let tanks = env.register(RentTank, (asset.address(),));
    let owner = CodeOwnerClient::new(&env, &env.register(CodeOwner, ()));
    let tag = String::from_str(&env, "vault");
    let code_a = env.deployer().upload_contract_wasm(CODE_A);
    let code_b = env.deployer().upload_contract_wasm(CODE_B);
    owner.set(&tag, &code_a);
    Fixture {
        tanks: RentTankClient::new(&env, &tanks),
        xlm: TokenClient::new(&env, &asset.address()),
        mint: StellarAssetClient::new(&env, &asset.address()),
        owner,
        dev: Address::generate(&env),
        tag,
        code_a,
        code_b,
        env,
    }
}

#[test]
fn a_stranger_renews_and_is_repaid_in_the_same_call() {
    let f = setup();
    let tank = f.open();
    let funder = f.funder(tank, 10 * XLM);
    f.advance(DAY_IN_LEDGERS);

    f.env.set_auths(&[]);
    let keeper = f.stranger();
    let reward = f.tanks.renew(&tank, &keeper, &0);

    assert!(reward > 0 && reward < MAX_REWARD);
    assert_eq!(f.xlm.balance(&keeper), reward);
    assert_eq!(f.tanks.refundable(&tank, &funder), 10 * XLM - reward);
    f.assert_solvent();
}

#[test]
fn renewing_really_extends_the_instance_and_the_code() {
    let f = setup();
    // Long enough that the default lifetime cannot satisfy it on its own.
    let target = f.target();
    let period = 170 * DAY_IN_LEDGERS;
    let tank = f.tanks.open(&f.dev, &target, &period, &MAX_REWARD, &0);
    assert!(f.env.deployer().get_contract_instance_ttl(&target) < period);
    assert!(f.env.deployer().get_contract_code_ttl(&target) < period);

    f.tanks.renew(&tank, &f.stranger(), &0);

    assert_eq!(f.env.deployer().get_contract_instance_ttl(&target), period);
    assert_eq!(f.env.deployer().get_contract_code_ttl(&target), period);
}

#[test]
fn a_second_renewal_waits_until_the_target_is_close_to_expiry() {
    let f = setup();
    let tank = f.open();
    f.funder(tank, 10 * XLM);
    let keeper = f.stranger();
    f.tanks.renew(&tank, &keeper, &0);

    assert_eq!(
        f.tanks.try_renew(&tank, &keeper, &0),
        Err(Ok(Error::NotDue))
    );
    f.advance(PERIOD - LEAD - 1);
    assert_eq!(
        f.tanks.try_renew(&tank, &keeper, &0),
        Err(Ok(Error::NotDue))
    );
    f.advance(1);
    f.tanks.renew(&tank, &keeper, &0);
    assert_eq!(f.tanks.tank(&tank).renewals, 2);
}

#[test]
fn the_repayment_climbs_from_a_fifth_to_the_maximum_and_stops() {
    let f = setup();
    let tank = f.open();
    f.funder(tank, 10 * XLM);

    assert_eq!(f.tanks.status(&tank).reward, MAX_REWARD / 5);
    f.advance(LEAD / 4);
    assert_eq!(f.tanks.status(&tank).reward, MAX_REWARD * 3 / 5);
    f.advance(LEAD / 4);
    assert_eq!(f.tanks.status(&tank).reward, MAX_REWARD);
    f.advance(LEAD);
    assert_eq!(f.tanks.status(&tank).reward, MAX_REWARD);
}

#[test]
fn a_keeper_can_refuse_a_low_repayment() {
    let f = setup();
    let tank = f.open();
    f.funder(tank, 10 * XLM);
    let keeper = f.stranger();
    assert_eq!(
        f.tanks.try_renew(&tank, &keeper, &(MAX_REWARD / 2)),
        Err(Ok(Error::RewardTooLow))
    );
    assert_eq!(f.tanks.tank(&tank).renewals, 0);
}

#[test]
fn an_empty_tank_can_still_be_renewed_as_a_gift() {
    let f = setup();
    let tank = f.open();
    let keeper = f.stranger();
    assert_eq!(f.tanks.renew(&tank, &keeper, &0), 0);
    assert_eq!(f.xlm.balance(&keeper), 0);
}

#[test]
fn prepaying_covers_every_renewal_at_its_worst_price() {
    let f = setup();
    let tank = f.open();
    let from = f.stranger();
    f.mint.mint(&from, &(5 * XLM));
    assert_eq!(f.tanks.prepay(&from, &tank, &3), 3 * MAX_REWARD);

    let keeper = f.stranger();
    for _ in 0..3 {
        f.advance(PERIOD);
        assert_eq!(f.tanks.renew(&tank, &keeper, &MAX_REWARD), MAX_REWARD);
    }
    assert_eq!(f.tanks.tank(&tank).balance, 0);
    assert_eq!(f.tanks.refundable(&tank, &from), 0);
}

#[test]
fn an_upgrade_stops_spending_even_when_only_the_shared_code_changed() {
    let f = setup();
    let tank = f.open();
    f.funder(tank, 10 * XLM);
    assert!(!f.tanks.status(&tank).paused);

    f.upgrade();

    assert!(f.tanks.status(&tank).paused);
    let keeper = f.stranger();
    f.advance(LEAD);
    assert_eq!(
        f.tanks.try_renew(&tank, &keeper, &0),
        Err(Ok(Error::CodeChanged))
    );
    assert_eq!(f.xlm.balance(&keeper), 0);
}

#[test]
fn more_than_half_the_shares_must_approve_new_code() {
    let f = setup();
    let tank = f.open();
    let a = f.funder(tank, 5 * XLM);
    let b = f.funder(tank, 4 * XLM);
    let c = f.funder(tank, XLM);
    f.upgrade();

    f.tanks.approve(&a, &tank, &f.code_b);
    assert!(f.tanks.status(&tank).paused, "exactly half is not enough");
    assert_eq!(
        f.tanks.try_approve(&a, &tank, &f.code_b),
        Err(Ok(Error::AlreadyApproved))
    );
    f.tanks.approve(&c, &tank, &f.code_b);
    assert!(!f.tanks.status(&tank).paused);
    f.tanks.renew(&tank, &f.stranger(), &0);
    assert_eq!(
        f.tanks.try_approve(&b, &tank, &f.code_b),
        Err(Ok(Error::NothingToApprove))
    );
}

#[test]
fn approval_is_for_the_reviewed_code_only() {
    let f = setup();
    let tank = f.open();
    let funder = f.funder(tank, XLM);
    f.upgrade();
    assert_eq!(
        f.tanks.try_approve(&funder, &tank, &f.code_a),
        Err(Ok(Error::HashMismatch))
    );
    assert_eq!(
        f.tanks.try_approve(&f.stranger(), &tank, &f.code_b),
        Err(Ok(Error::NotAFunder))
    );
}

#[test]
fn nobody_can_buy_the_vote_after_an_upgrade() {
    let f = setup();
    let tank = f.open();
    f.funder(tank, XLM);
    f.upgrade();
    let buyer = f.stranger();
    f.mint.mint(&buyer, &(100 * XLM));
    assert_eq!(
        f.tanks.try_fund(&buyer, &tank, &(100 * XLM)),
        Err(Ok(Error::CodeChanged))
    );
}

#[test]
fn a_vote_never_carries_over_to_different_code() {
    let f = setup();
    let tank = f.open();
    let a = f.funder(tank, 4 * XLM);
    let b = f.funder(tank, 6 * XLM);
    f.upgrade();
    f.tanks.approve(&a, &tank, &f.code_b);

    // The target goes back, then forward again: `a` may vote again, and the
    // old vote is not double counted.
    let demo = f
        .env
        .deployer()
        .upload_contract_wasm(third_code().as_slice());
    f.owner.set(&f.tag, &demo);
    f.tanks.approve(&a, &tank, &demo);
    f.upgrade();
    f.tanks.approve(&a, &tank, &f.code_b);
    assert_eq!(f.tanks.tank(&tank).ballot.shares, 4 * XLM);
    assert!(f.tanks.status(&tank).paused);

    f.tanks.refund(&a, &tank);
    assert_eq!(f.tanks.tank(&tank).ballot.shares, 0);
    f.tanks.approve(&b, &tank, &f.code_b);
    assert!(!f.tanks.status(&tank).paused);
}

/// `CODE_A` plus an empty custom section: valid Wasm with another hash.
fn third_code() -> std::vec::Vec<u8> {
    let mut code = CODE_A.to_vec();
    code.extend_from_slice(&[0x00, 0x02, 0x01, b'x']);
    code
}

#[test]
fn a_funder_leaving_can_settle_the_vote() {
    let f = setup();
    let tank = f.open();
    let yes = f.funder(tank, 4 * XLM);
    let absent = f.funder(tank, 6 * XLM);
    f.upgrade();
    f.tanks.approve(&yes, &tank, &f.code_b);
    assert!(f.tanks.status(&tank).paused);
    f.tanks.refund(&absent, &tank);
    assert!(!f.tanks.status(&tank).paused);
}

#[test]
fn refunds_share_the_cost_of_renewals_already_made() {
    let f = setup();
    let tank = f.open();
    let a = f.funder(tank, 10 * XLM);
    f.advance(LEAD);
    f.tanks.renew(&tank, &f.stranger(), &0);
    // `b` joins after one renewal was paid, and must not pay for it.
    let b = f.funder(tank, 9 * XLM);

    assert_eq!(f.tanks.refund(&b, &tank), 9 * XLM);
    assert_eq!(f.tanks.refund(&a, &tank), 9 * XLM);
    assert_eq!(f.tanks.try_refund(&a, &tank), Err(Ok(Error::NotAFunder)));
    f.assert_solvent();
}

#[test]
fn refunds_work_while_paused() {
    let f = setup();
    let tank = f.open();
    let funder = f.funder(tank, 3 * XLM);
    f.upgrade();
    assert_eq!(f.tanks.refund(&funder, &tank), 3 * XLM);
}

#[test]
fn usage_charges_cannot_be_withdrawn_by_a_late_funder() {
    let f = setup();
    let tank = f.open();
    let user = f.stranger();
    f.mint.mint(&user, &(50 * XLM));
    f.tanks.pay(&user, &tank, &(50 * XLM));

    let late = f.funder(tank, XLM);
    assert_eq!(f.tanks.refund(&late, &tank), XLM);
    assert_eq!(f.tanks.tank(&tank).usage, 50 * XLM);
    f.assert_solvent();
}

#[test]
fn usage_charges_are_spent_before_contributions() {
    let f = setup();
    let tank = f.open();
    let user = f.stranger();
    f.mint.mint(&user, &XLM);
    f.tanks.pay(&user, &tank, &(XLM / 2));
    let funder = f.funder(tank, 5 * XLM);
    f.advance(LEAD);

    f.tanks.renew(&tank, &f.stranger(), &0);

    assert_eq!(f.tanks.tank(&tank).usage, 0);
    assert_eq!(f.tanks.refundable(&tank, &funder), 5 * XLM - XLM / 2);
    f.assert_solvent();
}

#[test]
fn a_spent_tank_starts_a_new_round_without_reviving_old_shares() {
    let f = setup();
    let tank = f.open();
    let old = f.funder(tank, XLM);
    f.advance(LEAD);
    f.tanks.renew(&tank, &f.stranger(), &0);
    assert_eq!(f.tanks.tank(&tank).balance, 0);

    let new = f.funder(tank, 2 * XLM);
    assert_eq!(f.tanks.refundable(&tank, &old), 0);
    assert_eq!(f.tanks.refund(&new, &tank), 2 * XLM);
}

#[test]
fn a_metered_contract_pays_its_own_rent() {
    let f = setup();
    let id = f.env.register(MeteredDemo, (f.stranger(),));
    let demo = MeteredDemoClient::new(&f.env, &id);
    let tank = f.tanks.open(&f.dev, &id, &PERIOD, &MAX_REWARD, &0);
    demo.set_meter(&Meter {
        contract: f.tanks.address.clone(),
        tank,
        max_toll: XLM,
    });
    f.tanks.set_toll(&tank, &(XLM / 10));

    let user = f.stranger();
    f.mint.mint(&user, &XLM);
    assert_eq!(demo.hit(&user), 1);
    assert_eq!(demo.hit(&user), 2);

    assert_eq!(f.tanks.tank(&tank).usage, XLM / 5);
    assert_eq!(f.xlm.balance(&user), XLM * 4 / 5);
}

#[test]
fn terms_and_amounts_are_checked() {
    let f = setup();
    let target = f.target();
    let too_long = 181 * DAY_IN_LEDGERS;
    for period in [0, MIN_PERIOD - 1, too_long] {
        assert_eq!(
            f.tanks.try_open(&f.dev, &target, &period, &MAX_REWARD, &0),
            Err(Ok(Error::InvalidPeriod))
        );
    }
    assert_eq!(
        f.tanks.try_open(&f.dev, &target, &PERIOD, &0, &0),
        Err(Ok(Error::InvalidAmount))
    );
    for unsupported in [f.xlm.address.clone(), f.stranger()] {
        assert_eq!(
            f.tanks
                .try_open(&f.dev, &unsupported, &PERIOD, &MAX_REWARD, &0),
            Err(Ok(Error::UnsupportedTarget))
        );
    }
    let tank = f.open();
    let from = f.stranger();
    assert_eq!(
        f.tanks.try_fund(&from, &tank, &(MIN_FUNDING - 1)),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        f.tanks.try_prepay(&from, &tank, &0),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        f.tanks.try_pay(&from, &tank, &-1),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(f.tanks.try_renew(&99, &from, &0), Err(Ok(Error::NoTank)));
}

#[test]
fn spending_someone_elses_money_needs_their_signature() {
    let f = setup();
    let tank = f.open();
    let funder = f.funder(tank, 2 * XLM);
    f.mint.mint(&funder, &(5 * XLM));
    f.env.set_auths(&[]);
    assert!(f.tanks.try_fund(&funder, &tank, &XLM).is_err());
    assert!(f.tanks.try_prepay(&funder, &tank, &1).is_err());
    assert!(f.tanks.try_pay(&funder, &tank, &XLM).is_err());
    assert!(f.tanks.try_refund(&funder, &tank).is_err());
    assert!(f.tanks.try_save(&funder, &XLM).is_err());
    assert!(f.tanks.try_charge(&funder, &tank, &XLM).is_err());
    assert!(f.tanks.try_withdraw(&f.dev, &1).is_err());
    assert!(f.tanks.try_set_autopay(&tank, &XLM).is_err());
    assert!(f.tanks.try_set_toll(&tank, &XLM).is_err());
    assert!(f.tanks.try_set_terms(&tank, &PERIOD, &XLM).is_err());
    f.upgrade_unsigned();
    assert!(f.tanks.try_approve(&funder, &tank, &f.code_b).is_err());
}

impl Fixture<'_> {
    fn upgrade_unsigned(&self) {
        self.env.as_contract(&self.owner.address, || {
            self.env.executable_refs().set(&self.tag, &self.code_b)
        });
    }
}

#[test]
fn tank_records_outlive_the_next_renewal() {
    let f = setup();
    let tank = f.open();
    f.env.as_contract(&f.tanks.address, || {
        let ttl = f.env.storage().persistent().get_ttl(&DataKey::Tank(tank));
        assert!(ttl > PERIOD);
    });
}

impl Fixture<'_> {
    fn save(&self, amount: i128) {
        self.mint.mint(&self.dev, &amount);
        self.tanks.save(&self.dev, &amount);
    }
}

#[test]
fn savings_keep_several_contracts_live_and_can_be_taken_back() {
    let f = setup();
    f.save(10 * XLM);
    let tanks = [f.open(), f.open()];
    let keeper = f.stranger();
    f.advance(LEAD);
    for tank in tanks {
        assert_eq!(f.tanks.status(&tank).reward, 0, "off until asked for");
        f.tanks.set_autopay(&tank, &MAX_REWARD);
        assert_eq!(f.tanks.renew(&tank, &keeper, &0), MAX_REWARD);
    }
    assert_eq!(f.tanks.savings(&f.dev), 10 * XLM - 2 * MAX_REWARD);
    f.assert_solvent();

    assert_eq!(f.tanks.withdraw(&f.dev, &(8 * XLM)), 0);
    assert_eq!(f.xlm.balance(&f.dev), 8 * XLM);
    assert_eq!(
        f.tanks.try_withdraw(&f.dev, &1),
        Err(Ok(Error::InsufficientSavings))
    );
}

#[test]
fn savings_are_spent_last_and_never_past_the_limit() {
    let f = setup();
    f.save(10 * XLM);
    let tank = f.open();
    f.tanks.set_autopay(&tank, &(XLM / 5));
    let user = f.stranger();
    f.mint.mint(&user, &XLM);
    f.tanks.pay(&user, &tank, &(XLM / 2));
    f.advance(LEAD);

    // Half from the payment, a fifth from savings, and no more than that.
    assert_eq!(f.tanks.renew(&tank, &f.stranger(), &0), XLM * 7 / 10);
    assert_eq!(f.tanks.savings(&f.dev), 10 * XLM - XLM / 5);
    f.assert_solvent();
}

#[test]
fn savings_stop_paying_when_the_code_changes_until_the_owner_agrees() {
    let f = setup();
    f.save(10 * XLM);
    let tank = f.open();
    f.tanks.set_autopay(&tank, &MAX_REWARD);
    f.upgrade();
    assert_eq!(
        f.tanks.try_renew(&tank, &f.stranger(), &0),
        Err(Ok(Error::CodeChanged))
    );
    assert_eq!(
        f.tanks.try_approve(&f.stranger(), &tank, &f.code_b),
        Err(Ok(Error::NotAFunder))
    );
    f.tanks.approve(&f.dev, &tank, &f.code_b);
    assert!(f.tanks.renew(&tank, &f.stranger(), &0) > 0);
}

#[test]
fn the_owner_cannot_approve_new_code_for_other_peoples_money() {
    let f = setup();
    let tank = f.open();
    f.funder(tank, XLM);
    f.upgrade();
    assert_eq!(
        f.tanks.try_approve(&f.dev, &tank, &f.code_b),
        Err(Ok(Error::NotAFunder))
    );
}

#[test]
fn the_owner_can_change_terms_only_while_nobody_else_has_money_in() {
    let f = setup();
    let tank = f.open();
    f.tanks.set_terms(&tank, &(90 * DAY_IN_LEDGERS), &(3 * XLM));
    assert_eq!(f.tanks.tank(&tank).period, 90 * DAY_IN_LEDGERS);
    let funder = f.funder(tank, XLM);
    assert_eq!(
        f.tanks.try_set_terms(&tank, &PERIOD, &(9 * XLM)),
        Err(Ok(Error::TermsLocked))
    );
    f.tanks.refund(&funder, &tank);
    f.tanks.set_terms(&tank, &PERIOD, &XLM);
    assert_eq!(
        f.tanks.try_set_terms(&tank, &(181 * DAY_IN_LEDGERS), &XLM),
        Err(Ok(Error::InvalidPeriod))
    );
}

#[test]
fn an_unmodified_contract_collects_a_toll_through_the_gate() {
    let f = setup();
    let gate = TollGateClient::new(
        &f.env,
        &f.env.register(TollGate, (f.tanks.address.clone(),)),
    );
    let tank = f.open();
    f.tanks.set_toll(&tank, &(XLM / 4));
    let user = f.stranger();
    f.mint.mint(&user, &XLM);
    let ping = symbol_short!("ping");

    let result: Val = gate.call(&user, &tank, &XLM, &ping, &Vec::new(&f.env));
    let count: u32 = result.into_val(&f.env);
    assert_eq!(count, 1);
    assert_eq!(f.tanks.tank(&tank).usage, XLM / 4);

    // A call that fails takes no toll.
    let missing = symbol_short!("missing");
    assert!(gate
        .try_call(&user, &tank, &XLM, &missing, &vec![&f.env])
        .is_err());
    assert_eq!(f.xlm.balance(&user), XLM * 3 / 4);
    f.assert_solvent();
}

#[test]
fn a_user_never_pays_more_than_they_agreed_to() {
    let f = setup();
    let tank = f.open();
    f.tanks.set_toll(&tank, &XLM);
    let user = f.stranger();
    f.mint.mint(&user, &XLM);
    assert_eq!(
        f.tanks.try_charge(&user, &tank, &(XLM - 1)),
        Err(Ok(Error::TollTooHigh))
    );
    f.tanks.set_toll(&tank, &0);
    f.tanks.charge(&user, &tank, &0);
    assert_eq!(f.xlm.balance(&user), XLM);
}

#[test]
fn spent_funders_cannot_block_the_owners_savings() {
    let f = setup();
    f.save(10 * XLM);
    let tank = f.open();
    f.tanks.set_autopay(&tank, &MAX_REWARD);
    f.funder(tank, XLM);
    f.advance(LEAD);
    // Uses up the whole contribution and part of the savings.
    f.tanks.renew(&tank, &f.stranger(), &0);
    assert_eq!(f.tanks.tank(&tank).balance, 0);
    assert!(f.tanks.tank(&tank).total_shares > 0);

    f.upgrade();
    f.tanks.approve(&f.dev, &tank, &f.code_b);
    assert!(!f.tanks.status(&tank).paused);
}

#[test]
fn a_new_tank_does_not_pay_for_time_the_target_already_has() {
    let f = setup();
    let now = f.env.ledger().sequence();
    let live_until = now + 100 * DAY_IN_LEDGERS;
    let tank = f
        .tanks
        .open(&f.dev, &f.target(), &PERIOD, &MAX_REWARD, &live_until);
    f.funder(tank, 5 * XLM);
    assert_eq!(f.tanks.tank(&tank).due_at, live_until - LEAD);
    assert_eq!(
        f.tanks.try_renew(&tank, &f.stranger(), &0),
        Err(Ok(Error::NotDue))
    );
    f.advance(100 * DAY_IN_LEDGERS - LEAD);
    assert!(f.tanks.renew(&tank, &f.stranger(), &0) > 0);

    let impossible = f.env.ledger().sequence() + 181 * DAY_IN_LEDGERS;
    assert_eq!(
        f.tanks
            .try_open(&f.dev, &f.target(), &PERIOD, &MAX_REWARD, &impossible),
        Err(Ok(Error::InvalidPeriod))
    );
}
