use multiversx_sc_scenario::imports::*;
use pittz_claims::PittzClaims;

const OWNER: TestAddress = TestAddress::new("owner");
const HOLDER: TestAddress = TestAddress::new("holder");
const OTHER: TestAddress = TestAddress::new("other");
const TEAM: TestAddress = TestAddress::new("team");
const SC: TestSCAddress = TestSCAddress::new("pittz-claims");
const TOKEN: TestTokenIdentifier = TestTokenIdentifier::new("PITTZTEST-123456");
const WRONG: TestTokenIdentifier = TestTokenIdentifier::new("BONEZ-ff9a73");

fn setup() -> ScenarioWorld {
    let mut world = ScenarioWorld::new();
    world.register_contract("str:pittz-claims", pittz_claims::ContractBuilder);
    world
        .account(OWNER)
        .nonce(1)
        .esdt_balance(TOKEN, 200u64)
        .esdt_balance(WRONG, 200u64);
    for wallet in [HOLDER, OTHER, TEAM] {
        world.account(wallet).nonce(1);
    }
    world
        .tx()
        .from(OWNER)
        .raw_deploy()
        .code(BytesValue::from("str:pittz-claims"))
        .new_address(SC)
        .whitebox(pittz_claims::contract_obj, |sc| {
            sc.init(TOKEN.to_token_id(), TEAM.to_managed_address())
        });
    world
        .tx()
        .from(OWNER)
        .to(SC)
        .raw_call("appendSchedule")
        .argument(&100u64)
        .argument(&50u64)
        .run();
    world
}

fn fund(world: &mut ScenarioWorld) {
    world
        .tx()
        .from(OWNER)
        .to(SC)
        .raw_call("fundReserve")
        .payment(Payment::new(
            TOKEN,
            0,
            NonZeroBigUint::try_from(150u128).unwrap(),
        ))
        .run();
}

fn at(world: &mut ScenarioWorld, timestamp: u64) {
    world
        .current_block()
        .block_timestamp_seconds(TimestampSeconds::new(timestamp));
}

fn cycle(world: &mut ScenarioWorld, endpoint: &str, id: u64, opens: u64, deadline: u64) {
    world
        .tx()
        .from(OWNER)
        .to(SC)
        .raw_call(endpoint)
        .argument(&id)
        .argument(&opens)
        .argument(&deadline)
        .argument(&[1u8; 32])
        .run();
}

#[test]
fn prefund_is_exact_and_locks_the_schedule() {
    let mut world = setup();
    world
        .tx()
        .from(OWNER)
        .to(SC)
        .raw_call("fundReserve")
        .payment(Payment::new(
            TOKEN,
            0,
            NonZeroBigUint::try_from(149u128).unwrap(),
        ))
        .with_result(ExpectError(4, "Fund the full schedule"))
        .run();
    world
        .tx()
        .from(OWNER)
        .to(SC)
        .raw_call("fundReserve")
        .payment(Payment::new(
            WRONG,
            0,
            NonZeroBigUint::try_from(150u128).unwrap(),
        ))
        .with_result(ExpectError(4, "Wrong test token"))
        .run();
    fund(&mut world);
    world
        .tx()
        .from(OWNER)
        .to(SC)
        .raw_call("appendSchedule")
        .argument(&1u64)
        .with_result(ExpectError(4, "Schedule locked"))
        .run();
    world
        .tx()
        .from(OWNER)
        .to(SC)
        .raw_call("fundReserve")
        .payment(Payment::new(
            TOKEN,
            0,
            NonZeroBigUint::try_from(1u128).unwrap(),
        ))
        .with_result(ExpectError(4, "Reserve already funded"))
        .run();
    world
        .check_account(OWNER)
        .esdt_balance(TOKEN, 50u64)
        .esdt_balance(WRONG, 200u64);
    world.check_account(SC).esdt_balance(TOKEN, 150u64);
}

#[test]
fn cancel_releases_same_week_and_pause_freezes_pending_open() {
    let mut world = setup();
    fund(&mut world);
    cycle(&mut world, "createCycle", 1, 100, 200);
    world
        .tx()
        .from(OWNER)
        .to(SC)
        .raw_call("cancelCycle")
        .argument(&1u64)
        .run();
    world
        .query()
        .to(SC)
        .whitebox(pittz_claims::contract_obj, |sc| {
            assert_eq!(sc.reserve().get(), BigUint::from(150u64));
            assert_eq!(sc.next_week().get(), 1);
            assert_eq!(sc.scheduled_budget(1), BigUint::from(100u64));
        });
    cycle(&mut world, "createCycle", 2, 100, 200);
    at(&mut world, 80);
    world
        .tx()
        .from(OWNER)
        .to(SC)
        .raw_call("pauseDistribution")
        .run();
    at(&mut world, 1080);
    world
        .query()
        .to(SC)
        .whitebox(pittz_claims::contract_obj, |sc| {
            assert_eq!(sc.now(), 80);
            assert_eq!(sc.next_week().get(), 1);
        });
    world
        .tx()
        .from(OWNER)
        .to(SC)
        .raw_call("resumeDistribution")
        .run();
    at(&mut world, 1099);
    world
        .tx()
        .from(OWNER)
        .to(SC)
        .whitebox(pittz_claims::contract_obj, |sc| {
            let mut rows = MultiValueEncoded::new();
            rows.push((HOLDER.to_managed_address(), BigUint::from(100u64)).into());
            sc.add_allocations(2, rows);
            sc.seal_cycle(2);
        });
    cycle(&mut world, "createCycle", 3, 1213300, 1213400);
    world
        .query()
        .to(SC)
        .whitebox(pittz_claims::contract_obj, |sc| {
            assert_eq!(sc.budget(3).get(), BigUint::from(50u64));
            assert_eq!(sc.reserve().get(), BigUint::zero());
        });
}

#[test]
fn pause_preserves_remaining_claim_time_and_expiry_pays_team_once() {
    let mut world = setup();
    fund(&mut world);
    cycle(&mut world, "createCycle", 1, 100, 200);
    world
        .tx()
        .from(OWNER)
        .to(SC)
        .whitebox(pittz_claims::contract_obj, |sc| {
            let mut rows = MultiValueEncoded::new();
            rows.push((HOLDER.to_managed_address(), BigUint::from(60u64)).into());
            rows.push((OTHER.to_managed_address(), BigUint::from(40u64)).into());
            sc.add_allocations(1, rows);
            sc.seal_cycle(1);
        });
    at(&mut world, 170);
    world
        .tx()
        .from(OTHER)
        .to(SC)
        .raw_call("pauseDistribution")
        .with_result(ExpectError(4, "Endpoint can only be called by owner"))
        .run();
    world
        .tx()
        .from(OWNER)
        .to(SC)
        .raw_call("pauseDistribution")
        .run();
    at(&mut world, 1170);
    for endpoint in ["claim", "expireCycle"] {
        world
            .tx()
            .from(HOLDER)
            .to(SC)
            .raw_call(endpoint)
            .argument(&1u64)
            .with_result(ExpectError(4, "Distribution paused"))
            .run();
    }
    world
        .tx()
        .from(OWNER)
        .to(SC)
        .raw_call("resumeDistribution")
        .run();
    at(&mut world, 1199);
    world
        .tx()
        .from(HOLDER)
        .to(SC)
        .raw_call("expireCycle")
        .argument(&1u64)
        .with_result(ExpectError(4, "Claim window still open"))
        .run();
    world
        .tx()
        .from(HOLDER)
        .to(SC)
        .raw_call("claim")
        .argument(&1u64)
        .run();
    at(&mut world, 1200);
    world
        .tx()
        .from(OTHER)
        .to(SC)
        .raw_call("claim")
        .argument(&1u64)
        .with_result(ExpectError(4, "Claim window closed"))
        .run();
    world
        .tx()
        .from(OTHER)
        .to(SC)
        .raw_call("expireCycle")
        .argument(&1u64)
        .run();
    world
        .tx()
        .from(OTHER)
        .to(SC)
        .raw_call("expireCycle")
        .argument(&1u64)
        .with_result(ExpectError(4, "Cycle closed"))
        .run();
    world.check_account(TEAM).esdt_balance(TOKEN, 40u64);
    world.check_account(HOLDER).esdt_balance(TOKEN, 60u64);
    world.check_account(OTHER).esdt_balance(TOKEN, 0u64);
    world.check_account(SC).esdt_balance(TOKEN, 50u64);
    world
        .query()
        .to(SC)
        .whitebox(pittz_claims::contract_obj, |sc| {
            assert_eq!(sc.expired(1).get(), BigUint::from(40u64));
            assert_eq!(sc.reserve().get(), BigUint::from(50u64));
            assert_eq!(sc.team_wallet().get(), TEAM.to_managed_address());
        });
}

fn allocate_and_seal(world: &mut ScenarioWorld, id: u64, wallet: TestAddress, amount: u64) {
    world
        .tx()
        .from(OWNER)
        .to(SC)
        .raw_call("addAllocations")
        .argument(&id)
        .argument(&wallet.to_managed_address::<StaticApi>())
        .argument(&amount)
        .run();
    world
        .tx()
        .from(OWNER)
        .to(SC)
        .raw_call("sealCycle")
        .argument(&id)
        .run();
}

#[test]
fn repeated_pauses_preserve_expiration_boundary() {
    let mut world = setup();
    fund(&mut world);
    cycle(&mut world, "createCycle", 1, 100, 200);
    allocate_and_seal(&mut world, 1, HOLDER, 100);
    at(&mut world, 150);
    world
        .tx()
        .from(OWNER)
        .to(SC)
        .raw_call("pauseDistribution")
        .run();
    at(&mut world, 250);
    world
        .tx()
        .from(OWNER)
        .to(SC)
        .raw_call("resumeDistribution")
        .run();
    at(&mut world, 260);
    world
        .tx()
        .from(OWNER)
        .to(SC)
        .raw_call("pauseDistribution")
        .run();
    at(&mut world, 1260);
    world
        .tx()
        .from(OWNER)
        .to(SC)
        .raw_call("resumeDistribution")
        .run();
    at(&mut world, 1299);
    world
        .tx()
        .from(OTHER)
        .to(SC)
        .raw_call("expireCycle")
        .argument(&1u64)
        .with_result(ExpectError(4, "Claim window still open"))
        .run();
    at(&mut world, 1300);
    world
        .tx()
        .from(HOLDER)
        .to(SC)
        .raw_call("claim")
        .argument(&1u64)
        .with_result(ExpectError(4, "Claim window closed"))
        .run();
    world
        .tx()
        .from(OTHER)
        .to(SC)
        .raw_call("expireCycle")
        .argument(&1u64)
        .run();
    world
        .query()
        .to(SC)
        .whitebox(pittz_claims::contract_obj, |sc| {
            assert_eq!(sc.now(), 200);
            assert_eq!(sc.paused_seconds().get(), 1100);
            assert_eq!(sc.expired(1).get(), BigUint::from(100u64));
            assert_eq!(sc.reserve().get(), BigUint::from(50u64));
        });
    world.check_account(TEAM).esdt_balance(TOKEN, 100u64);
    world.check_account(SC).esdt_balance(TOKEN, 50u64);
}

#[test]
fn expiration_preserves_another_cycles_allocations() {
    let mut world = setup();
    fund(&mut world);
    cycle(&mut world, "createCycle", 1, 100, 200);
    allocate_and_seal(&mut world, 1, HOLDER, 100);
    cycle(&mut world, "createCycle", 2, 1213300, 1213400);
    allocate_and_seal(&mut world, 2, OTHER, 50);
    at(&mut world, 200);
    world
        .tx()
        .from(OTHER)
        .to(SC)
        .raw_call("expireCycle")
        .argument(&1u64)
        .run();
    world.check_account(TEAM).esdt_balance(TOKEN, 100u64);
    world.check_account(SC).esdt_balance(TOKEN, 50u64);
    at(&mut world, 1213300);
    world
        .tx()
        .from(OTHER)
        .to(SC)
        .raw_call("claim")
        .argument(&2u64)
        .run();
    world
        .tx()
        .from(OTHER)
        .to(SC)
        .raw_call("claim")
        .argument(&2u64)
        .with_result(ExpectError(4, "Already claimed"))
        .run();
    at(&mut world, 1213400);
    world
        .tx()
        .from(HOLDER)
        .to(SC)
        .raw_call("expireCycle")
        .argument(&2u64)
        .run();
    world.check_account(TEAM).esdt_balance(TOKEN, 100u64);
    world.check_account(OTHER).esdt_balance(TOKEN, 50u64);
    world.check_account(SC).esdt_balance(TOKEN, 0u64);
}

#[test]
fn canceled_cycle_cannot_be_reused_or_refunded_twice() {
    let mut world = setup();
    fund(&mut world);
    cycle(&mut world, "createCycle", 1, 100, 200);
    world
        .tx()
        .from(OWNER)
        .to(SC)
        .raw_call("cancelCycle")
        .argument(&1u64)
        .run();
    for endpoint in ["cancelCycle", "sealCycle", "expireCycle"] {
        world
            .tx()
            .from(OWNER)
            .to(SC)
            .raw_call(endpoint)
            .argument(&1u64)
            .with_result(ExpectError(4, "Cycle closed"))
            .run();
    }
    world
        .tx()
        .from(OWNER)
        .to(SC)
        .raw_call("createCycle")
        .argument(&1u64)
        .argument(&100u64)
        .argument(&200u64)
        .argument(&[1u8; 32])
        .with_result(ExpectError(4, "Invalid or reused cycle ID"))
        .run();
    world
        .query()
        .to(SC)
        .whitebox(pittz_claims::contract_obj, |sc| {
            assert_eq!(sc.reserve().get(), BigUint::from(150u64));
            assert_eq!(sc.next_week().get(), 1);
        });
    world.check_account(SC).esdt_balance(TOKEN, 150u64);
}

#[test]
fn owner_endpoints_and_allocation_batches_enforce_access_and_rollback() {
    let mut world = setup();
    for endpoint in [
        "appendSchedule",
        "fundReserve",
        "createCycle",
        "pauseDistribution",
        "resumeDistribution",
        "cancelCycle",
        "sealCycle",
        "addAllocations",
    ] {
        world
            .tx()
            .from(OTHER)
            .to(SC)
            .raw_call(endpoint)
            .with_result(ExpectError(4, "Endpoint can only be called by owner"))
            .run();
    }
    fund(&mut world);
    cycle(&mut world, "createCycle", 1, 100, 200);
    world
        .tx()
        .from(OWNER)
        .to(SC)
        .raw_call("addAllocations")
        .argument(&1u64)
        .argument(&HOLDER.to_managed_address::<StaticApi>())
        .argument(&60u64)
        .argument(&OTHER.to_managed_address::<StaticApi>())
        .argument(&60u64)
        .with_result(ExpectError(4, "Cycle budget exceeded"))
        .run();
    world
        .query()
        .to(SC)
        .whitebox(pittz_claims::contract_obj, |sc| {
            assert_eq!(sc.allocated(1).get(), BigUint::zero());
            assert_eq!(
                sc.allocation(1, &HOLDER.to_managed_address()).get(),
                BigUint::zero()
            );
        });
    allocate_and_seal(&mut world, 1, HOLDER, 100);
    world
        .tx()
        .from(OWNER)
        .to(SC)
        .raw_call("cancelCycle")
        .argument(&1u64)
        .with_result(ExpectError(4, "Cycle sealed"))
        .run();
    world
        .tx()
        .from(OWNER)
        .to(SC)
        .raw_call("createCycle")
        .argument(&2u64)
        .argument(&(100u64 + 6 * 86400))
        .argument(&(200u64 + 6 * 86400))
        .argument(&[1u8; 32])
        .with_result(ExpectError(4, "Pittz cycle opens too early"))
        .run();
    at(&mut world, 100);
    world
        .tx()
        .from(OTHER)
        .to(SC)
        .raw_call("claim")
        .argument(&1u64)
        .with_result(ExpectError(4, "No eligible allocation"))
        .run();
    world.check_account(SC).esdt_balance(TOKEN, 150u64);
}

#[test]
fn deployment_requires_a_nonzero_team_wallet() {
    let mut world = setup();
    for team in [ManagedAddress::<StaticApi>::zero(), SC.to_managed_address()] {
        world
            .tx()
            .from(OWNER)
            .raw_deploy()
            .code(BytesValue::from("str:pittz-claims"))
            .new_address(TestSCAddress::new("invalid-team"))
            .argument(&TOKEN.to_token_id::<StaticApi>())
            .argument(&team)
            .with_result(ExpectError(4, "Team wallet required"))
            .run();
    }
}

#[test]
fn failed_expiration_can_be_retried_without_losing_the_remainder() {
    let mut world = setup();
    fund(&mut world);
    cycle(&mut world, "createCycle", 1, 100, 200);
    allocate_and_seal(&mut world, 1, HOLDER, 100);
    at(&mut world, 200);
    world.set_esdt_balance(SC, b"PITTZTEST-123456", 50u64);
    world
        .tx()
        .from(OTHER)
        .to(SC)
        .raw_call("expireCycle")
        .argument(&1u64)
        .with_result(ExpectError(10, "insufficient funds"))
        .run();
    world
        .query()
        .to(SC)
        .whitebox(pittz_claims::contract_obj, |sc| {
            assert!(!sc.closed(1).get());
            assert_eq!(sc.expired(1).get(), BigUint::zero());
            assert_eq!(sc.reserve().get(), BigUint::from(50u64));
        });
    world.check_account(TEAM).esdt_balance(TOKEN, 0u64);

    world.set_esdt_balance(SC, b"PITTZTEST-123456", 150u64);
    world
        .tx()
        .from(OTHER)
        .to(SC)
        .raw_call("expireCycle")
        .argument(&1u64)
        .run();
    world.check_account(TEAM).esdt_balance(TOKEN, 100u64);
    world.check_account(SC).esdt_balance(TOKEN, 50u64);
}

#[test]
fn central_time_guardrails_allow_dst_and_reject_overlong_windows() {
    let mut world = setup();
    fund(&mut world);
    let opens = 100u64;
    let dst_window = 6 * 86400 + 3600;
    let too_late = opens + dst_window + 1;
    world
        .tx()
        .from(OWNER)
        .to(SC)
        .raw_call("createCycle")
        .argument(&1u64)
        .argument(&opens)
        .argument(&too_late)
        .argument(&[1u8; 32])
        .with_result(ExpectError(4, "Invalid claim window"))
        .run();
    cycle(&mut world, "createCycle", 1, opens, opens + dst_window);
    allocate_and_seal(&mut world, 1, HOLDER, 100);

    let spring_open = opens + 7 * 86400 - 3600;
    cycle(&mut world, "createCycle", 2, spring_open, spring_open + 100);
}

#[test]
fn weekly_followup_cycles_allow_normal_and_fall_back_intervals() {
    for spacing in [7 * 86400, 7 * 86400 + 3600] {
        let mut world = setup();
        fund(&mut world);
        let opens = 100u64;
        cycle(&mut world, "createCycle", 1, opens, 200);
        allocate_and_seal(&mut world, 1, HOLDER, 100);
        let next_open = opens + spacing;
        cycle(&mut world, "createCycle", 2, next_open, next_open + 100);
        world
            .query()
            .to(SC)
            .whitebox(pittz_claims::contract_obj, |sc| {
                assert_eq!(sc.budget(2).get(), BigUint::from(50u64));
                assert_eq!(sc.reserve().get(), BigUint::zero());
            });
    }
}

#[test]
fn weekly_guard_rejects_one_second_before_the_spring_forward_minimum() {
    let mut world = setup();
    fund(&mut world);
    let opens = 100u64;
    cycle(&mut world, "createCycle", 1, opens, 200);
    allocate_and_seal(&mut world, 1, HOLDER, 100);
    let too_early = opens + 7 * 86400 - 3600 - 1;
    world
        .tx()
        .from(OWNER)
        .to(SC)
        .raw_call("createCycle")
        .argument(&2u64)
        .argument(&too_early)
        .argument(&(too_early + 100))
        .argument(&[2u8; 32])
        .with_result(ExpectError(4, "Pittz cycle opens too early"))
        .run();
    world
        .query()
        .to(SC)
        .whitebox(pittz_claims::contract_obj, |sc| {
            assert!(sc.budget(2).is_empty());
            assert_eq!(sc.reserve().get(), BigUint::from(50u64));
        });
}
