#![no_std]

//! Collects a contract's toll without changing the contract.
//!
//! A developer who cannot or does not want to upgrade sends users through
//! `call()` instead: it charges the tank's toll, then calls the target with the
//! user's own arguments, all in one transaction. Calls made directly to the
//! target stay free; nothing outside a contract can prevent those.
//!
//! **This must stay separate from the tank.** It calls whatever contract and
//! function it is told to, as itself. Here that is harmless, because it holds
//! nothing and nobody grants it anything. Inside the tank it would let anyone
//! call the token contract as the tank and take every deposit.

use soroban_sdk::{contract, contractclient, contractimpl, Address, Env, Symbol, Val, Vec};

#[contractclient(name = "TankClient")]
pub trait TankInterface {
    fn charge(env: Env, from: Address, tank: u64, max_toll: i128) -> Address;
}

const TANKS: soroban_sdk::Symbol = soroban_sdk::symbol_short!("tanks");

#[contract]
pub struct TollGate;

#[contractimpl]
impl TollGate {
    /// `tanks` is the rent tank contract this gate collects for.
    pub fn __constructor(env: Env, tanks: Address) {
        env.storage().instance().set(&TANKS, &tanks);
    }

    /// Pay the toll of `tank`, then call `function` on its target and return
    /// the result. If the call fails, the toll is not taken.
    pub fn call(
        env: Env,
        user: Address,
        tank: u64,
        max_toll: i128,
        function: Symbol,
        args: Vec<Val>,
    ) -> Val {
        user.require_auth();
        let tanks: Address = env.storage().instance().get(&TANKS).unwrap();
        let target = TankClient::new(&env, &tanks).charge(&user, &tank, &max_toll);
        env.invoke_contract(&target, &function, args)
    }
}
