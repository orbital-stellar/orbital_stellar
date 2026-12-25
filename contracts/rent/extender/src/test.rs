#![cfg(test)]

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Deployer as _, Events as _, Ledger as _},
    BytesN, Event as _,
};

const DAY: u32 = 17_280;
const MAX: u32 = 180 * DAY;
const CODE: &[u8] =
    include_bytes!("../../../../packages/abi-registry/test/fixtures/demo-emitter.wasm");

fn setup<'a>() -> (Env, RentExtenderClient<'a>, Address) {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| {
        l.sequence_number = 1_000;
        l.min_persistent_entry_ttl = 10 * DAY;
        l.max_entry_ttl = MAX;
    });
    let extender = RentExtenderClient::new(&env, &env.register(RentExtender, ()));
    let code = env.deployer().upload_contract_wasm(CODE);
    let target = env
        .deployer()
        .with_address(Address::generate(&env), BytesN::from_array(&env, &[7; 32]))
        .deploy_contract(soroban_sdk::ContractExecutable::Wasm(code), ());
    (env, extender, target)
}

#[test]
fn extends_the_target_and_says_who_paid() {
    let (env, extender, target) = setup();
    let payer = Address::generate(&env);

    let live_until = extender.extend(&payer, &target, &(60 * DAY));

    assert_eq!(
        env.events().all().filter_by_contract(&extender.address),
        [Extended {
            target: target.clone(),
            payer: payer.clone(),
            extended_at: 1_000,
            live_until: 1_000 + 60 * DAY,
        }
        .to_xdr(&env, &extender.address)]
    );
    assert_eq!(live_until, 1_000 + 60 * DAY);
    assert_eq!(env.deployer().get_contract_instance_ttl(&target), 60 * DAY);
    assert_eq!(env.deployer().get_contract_code_ttl(&target), 60 * DAY);
    assert_eq!(extender.count(), 1);
}

#[test]
fn never_shortens_a_longer_life() {
    let (env, extender, target) = setup();
    let payer = Address::generate(&env);
    extender.extend(&payer, &target, &(60 * DAY));
    extender.extend(&payer, &target, &(20 * DAY));
    assert_eq!(env.deployer().get_contract_instance_ttl(&target), 60 * DAY);
}

#[test]
fn can_keep_itself_alive() {
    let (env, extender, _) = setup();
    extender.extend(&Address::generate(&env), &extender.address, &(90 * DAY));
    assert_eq!(
        env.deployer().get_contract_instance_ttl(&extender.address),
        90 * DAY
    );
}

#[test]
fn nobody_is_named_as_the_payer_without_agreeing() {
    let (env, extender, target) = setup();
    env.set_auths(&[]);
    assert!(extender
        .try_extend(&Address::generate(&env), &target, &DAY)
        .is_err());
    assert_eq!(extender.count(), 0);
}

#[test]
fn refuses_periods_the_network_cannot_give() {
    let (env, extender, target) = setup();
    let payer = Address::generate(&env);
    for extend_to in [0, MAX + 1, u32::MAX] {
        assert_eq!(
            extender.try_extend(&payer, &target, &extend_to),
            Err(Ok(Error::InvalidPeriod))
        );
    }
    assert_eq!(extender.count(), 0);
}
