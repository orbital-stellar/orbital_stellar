#![no_std]

//! The smallest contract that pays its own rent: a counter whose every use
//! adds a small charge to its tank (see `contracts/rent/tank`).
//!
//! `upgrade()` exists so the tank's pause can be shown working.

use soroban_sdk::{
    contract, contractclient, contractimpl, contracttype, Address, BytesN, ContractExecutable, Env,
};

/// The one tank method a metered contract needs. Declared here rather than
/// imported so the tank's code is not compiled into this contract.
#[contractclient(name = "TankClient")]
pub trait TankInterface {
    fn pay(env: Env, from: Address, tank: u64, amount: i128);
}

#[contracttype]
enum DataKey {
    Admin,
    Meter,
    Uses,
}

/// Where the per-use charge goes and how much it is, in stroops.
#[contracttype]
#[derive(Clone)]
pub struct Meter {
    pub contract: Address,
    pub tank: u64,
    pub charge: i128,
}

#[contract]
pub struct MeteredDemo;

#[contractimpl]
impl MeteredDemo {
    pub fn __constructor(env: Env, admin: Address) {
        env.storage().instance().set(&DataKey::Admin, &admin);
    }

    /// Start charging. Separate from the constructor because a tank can only
    /// be opened for a contract that already exists.
    pub fn set_meter(env: Env, meter: Meter) {
        let admin: Address = env.storage().instance().get(&DataKey::Admin).unwrap();
        admin.require_auth();
        env.storage().instance().set(&DataKey::Meter, &meter);
    }

    /// Count one use, charge `user` for it, and return the total.
    pub fn hit(env: Env, user: Address) -> u32 {
        user.require_auth();
        if let Some(meter) = env
            .storage()
            .instance()
            .get::<DataKey, Meter>(&DataKey::Meter)
        {
            TankClient::new(&env, &meter.contract).pay(&user, &meter.tank, &meter.charge);
        }
        let uses = Self::uses(env.clone()) + 1;
        env.storage().instance().set(&DataKey::Uses, &uses);
        uses
    }

    pub fn uses(env: Env) -> u32 {
        env.storage().instance().get(&DataKey::Uses).unwrap_or(0)
    }

    pub fn upgrade(env: Env, code: BytesN<32>) {
        let admin: Address = env.storage().instance().get(&DataKey::Admin).unwrap();
        admin.require_auth();
        env.deployer()
            .update_current_contract(ContractExecutable::Wasm(code));
    }
}
