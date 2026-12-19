#![no_std]
use multiversx_sc::imports::*;

const DAY_SECONDS: u64 = 24 * 60 * 60;
const CENTRAL_DST_SHIFT: u64 = 60 * 60;
// The publisher supplies exact America/Chicago calendar times.
const MIN_CYCLE_SPACING: u64 = 7 * DAY_SECONDS - CENTRAL_DST_SHIFT;
const MAX_CLAIM_WINDOW: u64 = 6 * DAY_SECONDS + CENTRAL_DST_SHIFT;
const RESERVE_LIMIT: u64 = 33_000_000 * 1_000_000;

/// Devnet-only rewards. Eligibility and allocations are prepared off-chain.
#[multiversx_sc::contract]
pub trait PittzClaims {
    #[init]
    fn init(&self, token: TokenId, team: ManagedAddress) {
        require!(token.is_valid_esdt_identifier(), "Invalid test token");
        require!(
            token.ticker() == ManagedBuffer::from(b"PITTZTEST"),
            "Test token only"
        );
        require!(
            !team.is_zero() && !self.blockchain().is_smart_contract(&team),
            "Team wallet required"
        );
        self.team_wallet().set(team);
        self.reward_token().set(token);
    }

    /// Append scheduled Pittz cycle amounts in order, expressed in atomic units.
    #[only_owner]
    #[endpoint(appendSchedule)]
    fn append_schedule(&self, budgets: MultiValueEncoded<BigUint>) {
        require!(!self.schedule_locked().get(), "Schedule locked");
        require!(
            !budgets.is_empty() && budgets.len() <= 50,
            "Invalid schedule batch"
        );
        let mut total = self.schedule_total().get();
        for amount in budgets {
            require!(amount > 0u32, "Zero scheduled budget");
            total += &amount;
            require!(total <= RESERVE_LIMIT, "Reserve limit exceeded");
            self.schedule().push(&amount);
        }
        self.schedule_total().set(total);
    }

    /// Deposit the full configured schedule once. Later cycles use this reserve.
    #[only_owner]
    #[payable("*")]
    #[endpoint(fundReserve)]
    fn fund_reserve(&self) {
        require!(!self.schedule_locked().get(), "Reserve already funded");
        let payment = self.call_value().single();
        require!(
            payment.token_identifier == self.reward_token().get(),
            "Wrong test token"
        );
        require!(payment.is_fungible(), "Fungible test token required");
        let amount = payment.amount.as_big_uint();
        require!(
            *amount == self.schedule_total().get(),
            "Fund the full schedule"
        );
        self.reserve().set(amount);
        self.schedule_locked().set(true);
        self.next_week().set(1u32);
    }

    #[only_owner]
    #[endpoint(pauseDistribution)]
    fn pause_distribution(&self) {
        require!(self.schedule_locked().get(), "Reserve not funded");
        self.require_running();
        self.paused_at().set(self.wall_time());
        self.paused().set(true);
    }

    #[only_owner]
    #[endpoint(resumeDistribution)]
    fn resume_distribution(&self) {
        require!(self.paused().get(), "Distribution not paused");
        let duration = self.wall_time() - self.paused_at().get();
        self.paused_seconds().update(|elapsed| *elapsed += duration);
        self.paused().set(false);
    }

    /// Stage the next Pittz cycle using the next scheduled reserve allotment.
    #[only_owner]
    #[endpoint(createCycle)]
    fn create_cycle(&self, cycle: u64, opens: u64, deadline: u64, manifest: ManagedByteArray<32>) {
        self.require_running();
        require!(self.schedule_locked().get(), "Reserve not funded");
        require!(self.staged_pittz().is_empty(), "Pittz cycle already staged");
        let week = self.next_week().get() as usize;
        require!(week <= self.schedule().len(), "Schedule exhausted");
        require!(
            opens >= self.next_pittz_opens().get(),
            "Pittz cycle opens too early"
        );
        let amount = self.schedule().get(week);
        self.create(cycle, opens, deadline, manifest, &amount);
        self.reserve().update(|reserve| *reserve -= &amount);
        self.staged_pittz().set(cycle);
    }

    fn create(
        &self,
        cycle: u64,
        opens: u64,
        deadline: u64,
        manifest: ManagedByteArray<32>,
        amount: &BigUint,
    ) {
        require!(
            cycle > 0 && self.budget(cycle).is_empty(),
            "Invalid or reused cycle ID"
        );
        require!(
            opens > self.now()
                && deadline > opens
                && opens <= u64::MAX - MIN_CYCLE_SPACING
                && deadline - opens <= MAX_CLAIM_WINDOW,
            "Invalid claim window"
        );
        self.budget(cycle).set(amount);
        self.opens(cycle).set(opens);
        self.deadline(cycle).set(deadline);
        self.manifest(cycle).set(manifest);
    }

    /// Every wallet can be assigned only once. A failed batch reverts in full.
    #[only_owner]
    #[endpoint(addAllocations)]
    fn add_allocations(
        &self,
        cycle: u64,
        entries: MultiValueEncoded<MultiValue2<ManagedAddress, BigUint>>,
    ) {
        self.require_running();
        self.require_cycle(cycle);
        require!(!self.closed(cycle).get(), "Cycle closed");
        require!(!self.sealed(cycle).get(), "Cycle sealed");
        require!(
            self.now() < self.opens(cycle).get(),
            "Publication window closed"
        );
        require!(
            !entries.is_empty() && entries.len() <= 50,
            "Batch must contain 1 to 50 wallets"
        );
        let mut total = self.allocated(cycle).get();
        for entry in entries {
            let (wallet, amount) = entry.into_tuple();
            require!(
                !wallet.is_zero() && !self.blockchain().is_smart_contract(&wallet),
                "Holder wallet required"
            );
            require!(amount > 0u32, "Allocation must be positive");
            require!(
                self.allocation(cycle, &wallet).is_empty(),
                "Duplicate allocation"
            );
            total += &amount;
            require!(total <= self.budget(cycle).get(), "Cycle budget exceeded");
            self.allocation(cycle, &wallet).set(amount);
        }
        self.allocated(cycle).set(total);
    }

    #[only_owner]
    #[endpoint(sealCycle)]
    fn seal_cycle(&self, cycle: u64) {
        self.require_running();
        self.require_cycle(cycle);
        require!(!self.closed(cycle).get(), "Cycle closed");
        require!(!self.sealed(cycle).get(), "Cycle sealed");
        require!(
            self.now() < self.opens(cycle).get(),
            "Publication window closed"
        );
        require!(
            self.allocated(cycle).get() == self.budget(cycle).get(),
            "Allocations must equal funded budget"
        );
        let next_open = self.opens(cycle).get() + MIN_CYCLE_SPACING;
        self.next_week().update(|week| *week += 1);
        self.next_pittz_opens().set(next_open);
        self.staged_pittz().clear();
        self.sealed(cycle).set(true);
    }

    #[endpoint(claim)]
    fn claim(&self, cycle: u64) {
        self.require_running();
        self.require_cycle(cycle);
        require!(!self.closed(cycle).get(), "Cycle closed");
        require!(self.sealed(cycle).get(), "Cycle not sealed");
        let now = self.now();
        require!(now >= self.opens(cycle).get(), "Claim window not open");
        require!(now < self.deadline(cycle).get(), "Claim window closed");
        let caller = self.blockchain().get_caller();
        require!(!self.claimed(cycle, &caller).get(), "Already claimed");
        let amount = self.allocation(cycle, &caller).get();
        require!(amount > 0u32, "No eligible allocation");
        self.claimed(cycle, &caller).set(true);
        self.claimed_total(cycle).update(|total| *total += &amount);
        self.tx()
            .to(&caller)
            .payment(Payment::new(
                self.reward_token().get(),
                0,
                amount.into_non_zero().unwrap(),
            ))
            .transfer();
    }

    /// Close an expired sealed cycle and transfer only its remainder to the fixed team wallet.
    #[endpoint(expireCycle)]
    fn expire_cycle(&self, cycle: u64) {
        self.require_running();
        self.require_cycle(cycle);
        require!(!self.closed(cycle).get(), "Cycle closed");
        require!(self.sealed(cycle).get(), "Cancel the unsealed cycle");
        require!(
            self.now() >= self.deadline(cycle).get(),
            "Claim window still open"
        );
        let remaining = self.budget(cycle).get() - self.claimed_total(cycle).get();
        self.expired(cycle).set(&remaining);
        self.closed(cycle).set(true);
        if remaining > 0u32 {
            let team = self.team_wallet().get();
            self.tx()
                .to(&team)
                .payment(Payment::new(
                    self.reward_token().get(),
                    0,
                    remaining.into_non_zero().unwrap(),
                ))
                .transfer();
        }
    }

    /// Release an unsealed commitment without consuming its scheduled week.
    #[only_owner]
    #[endpoint(cancelCycle)]
    fn cancel_cycle(&self, cycle: u64) {
        self.require_running();
        self.require_cycle(cycle);
        require!(!self.closed(cycle).get(), "Cycle closed");
        require!(!self.sealed(cycle).get(), "Cycle sealed");
        self.closed(cycle).set(true);
        self.canceled(cycle).set(true);
        let amount = self.budget(cycle).get();
        self.reserve().update(|reserve| *reserve += &amount);
        self.staged_pittz().clear();
    }

    fn require_running(&self) {
        require!(!self.paused().get(), "Distribution paused");
    }

    fn wall_time(&self) -> u64 {
        self.blockchain()
            .get_block_timestamp_seconds()
            .as_u64_seconds()
    }

    #[view(getDistributionTime)]
    fn now(&self) -> u64 {
        let timestamp = if self.paused().get() {
            self.paused_at().get()
        } else {
            self.wall_time()
        };
        timestamp - self.paused_seconds().get()
    }

    fn require_cycle(&self, cycle: u64) {
        require!(!self.budget(cycle).is_empty(), "Unknown cycle");
    }

    #[view(getScheduledBudget)]
    fn scheduled_budget(&self, week: u32) -> BigUint {
        require!(
            week > 0 && week as usize <= self.schedule().len(),
            "Unknown week"
        );
        self.schedule().get(week as usize)
    }

    #[storage_mapper("schedule")]
    fn schedule(&self) -> VecMapper<BigUint>;
    #[view(getScheduleTotal)]
    #[storage_mapper("scheduleTotal")]
    fn schedule_total(&self) -> SingleValueMapper<BigUint>;
    #[view(isReserveFunded)]
    #[storage_mapper("scheduleLocked")]
    fn schedule_locked(&self) -> SingleValueMapper<bool>;
    #[view(getReserve)]
    #[storage_mapper("reserve")]
    fn reserve(&self) -> SingleValueMapper<BigUint>;
    #[view(getNextWeek)]
    #[storage_mapper("nextWeek")]
    fn next_week(&self) -> SingleValueMapper<u32>;
    #[view(getNextPittzOpens)]
    #[storage_mapper("nextPittzOpens")]
    fn next_pittz_opens(&self) -> SingleValueMapper<u64>;
    #[storage_mapper("stagedPittz")]
    fn staged_pittz(&self) -> SingleValueMapper<u64>;
    #[view(getTeamWallet)]
    #[storage_mapper("teamWallet")]
    fn team_wallet(&self) -> SingleValueMapper<ManagedAddress>;
    #[view(isPaused)]
    #[storage_mapper("paused")]
    fn paused(&self) -> SingleValueMapper<bool>;
    #[storage_mapper("pausedAt")]
    fn paused_at(&self) -> SingleValueMapper<u64>;
    #[view(getPausedSeconds)]
    #[storage_mapper("pausedSeconds")]
    fn paused_seconds(&self) -> SingleValueMapper<u64>;
    #[view(isCanceled)]
    #[storage_mapper("canceled")]
    fn canceled(&self, cycle: u64) -> SingleValueMapper<bool>;

    #[view(getRewardToken)]
    #[storage_mapper("rewardToken")]
    fn reward_token(&self) -> SingleValueMapper<TokenId>;
    #[view(getBudget)]
    #[storage_mapper("budget")]
    fn budget(&self, cycle: u64) -> SingleValueMapper<BigUint>;
    #[view(getOpens)]
    #[storage_mapper("opens")]
    fn opens(&self, cycle: u64) -> SingleValueMapper<u64>;
    #[view(getDeadline)]
    #[storage_mapper("deadline")]
    fn deadline(&self, cycle: u64) -> SingleValueMapper<u64>;
    #[view(getManifest)]
    #[storage_mapper("manifest")]
    fn manifest(&self, cycle: u64) -> SingleValueMapper<ManagedByteArray<32>>;
    #[view(getAllocated)]
    #[storage_mapper("allocated")]
    fn allocated(&self, cycle: u64) -> SingleValueMapper<BigUint>;
    #[view(isSealed)]
    #[storage_mapper("sealed")]
    fn sealed(&self, cycle: u64) -> SingleValueMapper<bool>;
    #[view(isClosed)]
    #[storage_mapper("closed")]
    fn closed(&self, cycle: u64) -> SingleValueMapper<bool>;
    #[view(getAllocation)]
    #[storage_mapper("allocation")]
    fn allocation(&self, cycle: u64, wallet: &ManagedAddress) -> SingleValueMapper<BigUint>;
    #[view(hasClaimed)]
    #[storage_mapper("claimed")]
    fn claimed(&self, cycle: u64, wallet: &ManagedAddress) -> SingleValueMapper<bool>;
    #[view(getClaimedTotal)]
    #[storage_mapper("claimedTotal")]
    fn claimed_total(&self, cycle: u64) -> SingleValueMapper<BigUint>;
    #[view(getExpired)]
    #[storage_mapper("expired")]
    fn expired(&self, cycle: u64) -> SingleValueMapper<BigUint>;
}
