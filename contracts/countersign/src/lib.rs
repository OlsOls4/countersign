#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, xdr::ToXdr,
    Address, Bytes, BytesN, Env, MuxedAddress, String, Symbol, Vec,
};

/// Canonical payload schema version.
pub const PAYLOAD_VERSION: u32 = 1;

/// FIPS 204 domain-separation context for supplier-signed invoices.
pub const INVOICE_CONTEXT: &[u8] = b"countersign/invoice/v1";

/// FIPS 204 domain-separation context for supplier-signed payout/key rotations.
pub const ROTATION_CONTEXT: &[u8] = b"countersign/rotation/v1";

/// Ledger TTL bump parameters (~30 days at ~5s/ledger).
const INSTANCE_LIFETIME_THRESHOLD: u32 = 100_000;
const INSTANCE_BUMP_AMOUNT: u32 = 518_400;
const PERSISTENT_LIFETIME_THRESHOLD: u32 = 100_000;
const PERSISTENT_BUMP_AMOUNT: u32 = 518_400;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    Unauthorized = 1,
    SupplierAlreadyExists = 2,
    SupplierNotFound = 3,
    SupplierInactive = 4,
    InvalidAmount = 5,
    TokenMismatch = 6,
    InvoiceExpired = 7,
    InvoiceAlreadyPaid = 8,
    RecipientMismatch = 9,
    MuxedIdMismatch = 10,
    RotationExpired = 11,
    InvalidRotationNonce = 12,
    RotationAlreadyPending = 13,
    NoPendingRotation = 14,
    CooldownActive = 15,
    ApprovalRequired = 16,
    ApprovalExpired = 17,
    ExceedsApprovedCap = 18,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Config,
    Bookkeeper(Address),
    Supplier(Symbol),
    SupplierIds,
    PendingRotation(Symbol),
    PaidInvoice(Symbol, String),
    InvoiceApproval(Symbol, String),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub admin: Address,
    pub token: Address,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Supplier {
    pub supplier_id: Symbol,
    pub name: String,
    pub pk: BytesN<1312>,
    pub payout: MuxedAddress,
    pub muxed_id: u64,
    pub rotation_delay_secs: u64,
    pub rotation_nonce: u64,
    pub active: bool,
    pub registered_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InvoiceApproval {
    pub max_amount: i128,
    pub expiry: u64,
    pub active: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Invoice {
    pub supplier_id: Symbol,
    pub invoice_id: String,
    pub token: Address,
    pub amount: i128,
    pub recipient: MuxedAddress,
    pub muxed_id: u64,
    pub expiry: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RotationRequest {
    pub supplier_id: Symbol,
    pub nonce: u64,
    pub new_payout: MuxedAddress,
    pub new_muxed_id: u64,
    pub new_pk: BytesN<1312>,
    pub expiry: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PendingRotation {
    pub supplier_id: Symbol,
    pub nonce: u64,
    pub new_payout: MuxedAddress,
    pub new_muxed_id: u64,
    pub new_pk: BytesN<1312>,
    pub proposed_at: u64,
    pub effective_at: u64,
}

/// Domain-separated canonical payload signed by a supplier for an invoice.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
struct CanonicalInvoicePayload {
    pub version: u32,
    pub contract: Address,
    pub network_id: BytesN<32>,
    pub admin: Address,
    pub supplier_id: Symbol,
    pub invoice_id: String,
    pub token: Address,
    pub amount: i128,
    pub recipient: MuxedAddress,
    pub muxed_id: u64,
    pub expiry: u64,
}

/// Domain-separated canonical payload signed by a supplier for payout/key rotation.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
struct CanonicalRotationPayload {
    pub version: u32,
    pub contract: Address,
    pub network_id: BytesN<32>,
    pub supplier_id: Symbol,
    pub nonce: u64,
    pub new_payout: MuxedAddress,
    pub new_muxed_id: u64,
    pub new_pk: BytesN<1312>,
    pub expiry: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SupplierRegistered {
    #[topic]
    pub supplier_id: Symbol,
    pub payout: MuxedAddress,
    pub muxed_id: u64,
    pub rotation_delay_secs: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SupplierStatusChanged {
    #[topic]
    pub supplier_id: Symbol,
    pub active: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BookkeeperUpdated {
    #[topic]
    pub bookkeeper: Address,
    pub enabled: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InvoiceApproved {
    #[topic]
    pub supplier_id: Symbol,
    pub invoice_id: String,
    pub max_amount: i128,
    pub expiry: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ApprovalRevoked {
    #[topic]
    pub supplier_id: Symbol,
    pub invoice_id: String,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InvoicePaid {
    #[topic]
    pub supplier_id: Symbol,
    pub invoice_id: String,
    pub amount: i128,
    pub recipient: MuxedAddress,
    pub muxed_id: u64,
    pub caller: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RotationProposed {
    #[topic]
    pub supplier_id: Symbol,
    pub nonce: u64,
    pub new_payout: MuxedAddress,
    pub new_muxed_id: u64,
    pub effective_at: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RotationCancelled {
    #[topic]
    pub supplier_id: Symbol,
    pub cancelled_nonce: u64,
    pub next_nonce: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RotationFinalized {
    #[topic]
    pub supplier_id: Symbol,
    pub new_payout: MuxedAddress,
    pub new_muxed_id: u64,
    pub next_nonce: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TreasuryDeposited {
    #[topic]
    pub from: Address,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TreasuryWithdrawn {
    #[topic]
    pub to: MuxedAddress,
    pub amount: i128,
}

#[contract]
pub struct CounterSignContract;

fn extend_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_LIFETIME_THRESHOLD, INSTANCE_BUMP_AMOUNT);
}

fn extend_persistent(env: &Env, key: &DataKey) {
    env.storage().persistent().extend_ttl(
        key,
        PERSISTENT_LIFETIME_THRESHOLD,
        PERSISTENT_BUMP_AMOUNT,
    );
}

fn read_config(env: &Env) -> Config {
    env.storage()
        .instance()
        .get(&DataKey::Config)
        .expect("contract not initialized")
}

fn check_muxed_id(payout: &MuxedAddress, muxed_id: u64) -> Result<(), Error> {
    if let Some(embedded) = payout.id() {
        if embedded != muxed_id {
            return Err(Error::MuxedIdMismatch);
        }
    }
    Ok(())
}

#[contractimpl]
impl CounterSignContract {
    /// Initialize the treasury with an admin and a Stellar Asset Contract (SAC) token.
    pub fn __constructor(env: Env, admin: Address, token: Address) {
        let config = Config { admin, token };
        env.storage().instance().set(&DataKey::Config, &config);
        extend_instance(&env);
    }

    /// Enable or disable a delegated bookkeeper who can settle two-sided approved invoices
    /// via `pay` but cannot approve PO caps, register suppliers, change roles, cancel rotations, or withdraw.
    pub fn set_bookkeeper(env: Env, bookkeeper: Address, enabled: bool) {
        let config = read_config(&env);
        config.admin.require_auth();
        extend_instance(&env);

        let key = DataKey::Bookkeeper(bookkeeper.clone());
        if enabled {
            env.storage().persistent().set(&key, &true);
            extend_persistent(&env, &key);
        } else {
            env.storage().persistent().remove(&key);
        }

        BookkeeperUpdated {
            bookkeeper,
            enabled,
        }
        .publish(&env);
    }

    /// Register a new supplier with their post-quantum ML-DSA-44 public key, payout address
    /// (supports G..., M..., C..., and Protocol 30 W... muxed contract addresses),
    /// reconciliation muxed_id, and payout rotation cooling-off delay in seconds.
    pub fn register_supplier(
        env: Env,
        supplier_id: Symbol,
        name: String,
        pk: BytesN<1312>,
        payout: MuxedAddress,
        muxed_id: u64,
        rotation_delay_secs: u64,
    ) -> Result<(), Error> {
        let config = read_config(&env);
        config.admin.require_auth();
        extend_instance(&env);

        check_muxed_id(&payout, muxed_id)?;

        let key = DataKey::Supplier(supplier_id.clone());
        if env.storage().persistent().has(&key) {
            return Err(Error::SupplierAlreadyExists);
        }

        let supplier = Supplier {
            supplier_id: supplier_id.clone(),
            name,
            pk,
            payout: payout.clone(),
            muxed_id,
            rotation_delay_secs,
            rotation_nonce: 0,
            active: true,
            registered_at: env.ledger().timestamp(),
        };

        env.storage().persistent().set(&key, &supplier);
        extend_persistent(&env, &key);

        let ids_key = DataKey::SupplierIds;
        let mut ids: Vec<Symbol> = env
            .storage()
            .persistent()
            .get(&ids_key)
            .unwrap_or_else(|| Vec::new(&env));
        ids.push_back(supplier_id.clone());
        env.storage().persistent().set(&ids_key, &ids);
        extend_persistent(&env, &ids_key);

        SupplierRegistered {
            supplier_id,
            payout,
            muxed_id,
            rotation_delay_secs,
        }
        .publish(&env);

        Ok(())
    }

    /// Pause or re-enable a registered supplier.
    pub fn set_supplier_active(env: Env, supplier_id: Symbol, active: bool) -> Result<(), Error> {
        let config = read_config(&env);
        config.admin.require_auth();
        extend_instance(&env);

        let key = DataKey::Supplier(supplier_id.clone());
        let mut supplier: Supplier = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::SupplierNotFound)?;

        supplier.active = active;
        env.storage().persistent().set(&key, &supplier);
        extend_persistent(&env, &key);

        SupplierStatusChanged {
            supplier_id,
            active,
        }
        .publish(&env);

        Ok(())
    }

    /// Record a buyer-side Purchase Order (PO) approval cap for a specific (supplier_id, invoice_id).
    /// Admin only. Required alongside the supplier's ML-DSA-44 signature before `pay` can move funds.
    pub fn approve_invoice(
        env: Env,
        supplier_id: Symbol,
        invoice_id: String,
        max_amount: i128,
        expiry: u64,
    ) -> Result<(), Error> {
        let config = read_config(&env);
        config.admin.require_auth();
        extend_instance(&env);

        if max_amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        let sup_key = DataKey::Supplier(supplier_id.clone());
        if !env.storage().persistent().has(&sup_key) {
            return Err(Error::SupplierNotFound);
        }

        let paid_key = DataKey::PaidInvoice(supplier_id.clone(), invoice_id.clone());
        if env.storage().persistent().has(&paid_key) {
            return Err(Error::InvoiceAlreadyPaid);
        }

        let approval = InvoiceApproval {
            max_amount,
            expiry,
            active: true,
        };
        let app_key = DataKey::InvoiceApproval(supplier_id.clone(), invoice_id.clone());
        env.storage().persistent().set(&app_key, &approval);
        extend_persistent(&env, &app_key);
        extend_persistent(&env, &sup_key);

        InvoiceApproved {
            supplier_id,
            invoice_id,
            max_amount,
            expiry,
        }
        .publish(&env);

        Ok(())
    }

    /// Revoke an active buyer-side Purchase Order approval before settlement (admin only).
    pub fn revoke_approval(
        env: Env,
        supplier_id: Symbol,
        invoice_id: String,
    ) -> Result<(), Error> {
        let config = read_config(&env);
        config.admin.require_auth();
        extend_instance(&env);

        let app_key = DataKey::InvoiceApproval(supplier_id.clone(), invoice_id.clone());
        if !env.storage().persistent().has(&app_key) {
            return Err(Error::ApprovalRequired);
        }
        env.storage().persistent().remove(&app_key);

        ApprovalRevoked {
            supplier_id,
            invoice_id,
        }
        .publish(&env);

        Ok(())
    }

    /// Return the canonical XDR bytes that a supplier must sign with ML-DSA-44
    /// under context `b"countersign/invoice/v1"` to authorize an invoice payment.
    pub fn signing_payload(env: Env, invoice: Invoice) -> Bytes {
        let config = read_config(&env);
        let canonical = CanonicalInvoicePayload {
            version: PAYLOAD_VERSION,
            contract: env.current_contract_address(),
            network_id: env.ledger().network_id(),
            admin: config.admin,
            supplier_id: invoice.supplier_id,
            invoice_id: invoice.invoice_id,
            token: invoice.token,
            amount: invoice.amount,
            recipient: invoice.recipient,
            muxed_id: invoice.muxed_id,
            expiry: invoice.expiry,
        };
        canonical.to_xdr(&env)
    }

    /// Return the canonical XDR bytes that a supplier must sign with their current
    /// ML-DSA-44 key under context `b"countersign/rotation/v1"` to propose a payout/key rotation.
    pub fn rotation_payload(env: Env, req: RotationRequest) -> Bytes {
        let canonical = CanonicalRotationPayload {
            version: PAYLOAD_VERSION,
            contract: env.current_contract_address(),
            network_id: env.ledger().network_id(),
            supplier_id: req.supplier_id,
            nonce: req.nonce,
            new_payout: req.new_payout,
            new_muxed_id: req.new_muxed_id,
            new_pk: req.new_pk,
            expiry: req.expiry,
        };
        canonical.to_xdr(&env)
    }

    /// Settle a two-sided approved invoice (buyer on-chain PO cap + supplier ML-DSA-44 signature).
    /// Callable by the treasury admin or an enabled bookkeeper.
    /// Panics with `Error(Crypto, InvalidInput)` if the ML-DSA-44 signature is invalid or any
    /// signed invoice field was tampered with.
    pub fn pay(
        env: Env,
        caller: Address,
        invoice: Invoice,
        sig: BytesN<2420>,
    ) -> Result<(), Error> {
        caller.require_auth();
        let config = read_config(&env);
        extend_instance(&env);

        let is_authorized = caller == config.admin || Self::is_bookkeeper(env.clone(), caller.clone());
        if !is_authorized {
            return Err(Error::Unauthorized);
        }

        let sup_key = DataKey::Supplier(invoice.supplier_id.clone());
        let supplier: Supplier = env
            .storage()
            .persistent()
            .get(&sup_key)
            .ok_or(Error::SupplierNotFound)?;

        if !supplier.active {
            return Err(Error::SupplierInactive);
        }

        if invoice.amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        if invoice.token != config.token {
            return Err(Error::TokenMismatch);
        }

        let now = env.ledger().timestamp();
        if now > invoice.expiry {
            return Err(Error::InvoiceExpired);
        }

        let paid_key = DataKey::PaidInvoice(invoice.supplier_id.clone(), invoice.invoice_id.clone());
        if env.storage().persistent().has(&paid_key) {
            return Err(Error::InvoiceAlreadyPaid);
        }

        // Verify Protocol 30 post-quantum ML-DSA-44 signature (CAP-87).
        // Panics with Error(Crypto, InvalidInput) on any invalid signature, altered field, or wrong context.
        let payload = Self::signing_payload(env.clone(), invoice.clone());
        let ctx = Bytes::from_slice(&env, INVOICE_CONTEXT);
        env.crypto()
            .ml_dsa_44_verify(&supplier.pk, &payload, &sig, &ctx);

        // Enforce buyer-side on-chain Purchase Order approval cap.
        let app_key =
            DataKey::InvoiceApproval(invoice.supplier_id.clone(), invoice.invoice_id.clone());
        let approval: InvoiceApproval = env
            .storage()
            .persistent()
            .get(&app_key)
            .ok_or(Error::ApprovalRequired)?;

        if !approval.active {
            return Err(Error::ApprovalRequired);
        }
        if now > approval.expiry {
            return Err(Error::ApprovalExpired);
        }
        if invoice.amount > approval.max_amount {
            return Err(Error::ExceedsApprovedCap);
        }

        // Enforce registered payout address and reconciliation muxed_id.
        if invoice.recipient != supplier.payout {
            return Err(Error::RecipientMismatch);
        }
        if invoice.muxed_id != supplier.muxed_id {
            return Err(Error::MuxedIdMismatch);
        }

        // Mark invoice paid and consume buyer approval before transfer (checks-effects-interactions).
        env.storage().persistent().set(&paid_key, &now);
        env.storage().persistent().remove(&app_key);
        extend_persistent(&env, &paid_key);
        extend_persistent(&env, &sup_key);

        // Transfer SAC token to the supplier's MuxedAddress (supports G..., M..., C..., W...).
        let token_client = token::Client::new(&env, &config.token);
        token_client.transfer(
            &env.current_contract_address(),
            &supplier.payout,
            &invoice.amount,
        );

        InvoicePaid {
            supplier_id: invoice.supplier_id,
            invoice_id: invoice.invoice_id,
            amount: invoice.amount,
            recipient: supplier.payout,
            muxed_id: supplier.muxed_id,
            caller,
        }
        .publish(&env);

        Ok(())
    }

    /// Propose a payout address and/or ML-DSA-44 key rotation signed by the supplier's
    /// CURRENT ML-DSA-44 key. Starts the supplier's cooling-off period.
    pub fn propose_rotation(
        env: Env,
        req: RotationRequest,
        sig: BytesN<2420>,
    ) -> Result<(), Error> {
        extend_instance(&env);

        let sup_key = DataKey::Supplier(req.supplier_id.clone());
        let supplier: Supplier = env
            .storage()
            .persistent()
            .get(&sup_key)
            .ok_or(Error::SupplierNotFound)?;

        if !supplier.active {
            return Err(Error::SupplierInactive);
        }

        let now = env.ledger().timestamp();
        if now > req.expiry {
            return Err(Error::RotationExpired);
        }

        if req.nonce != supplier.rotation_nonce {
            return Err(Error::InvalidRotationNonce);
        }

        check_muxed_id(&req.new_payout, req.new_muxed_id)?;

        let rot_key = DataKey::PendingRotation(req.supplier_id.clone());
        if env.storage().persistent().has(&rot_key) {
            return Err(Error::RotationAlreadyPending);
        }

        // Verify ML-DSA-44 signature with the supplier's current public key and rotation context.
        let payload = Self::rotation_payload(env.clone(), req.clone());
        let ctx = Bytes::from_slice(&env, ROTATION_CONTEXT);
        env.crypto()
            .ml_dsa_44_verify(&supplier.pk, &payload, &sig, &ctx);

        let effective_at = now.saturating_add(supplier.rotation_delay_secs);
        let pending = PendingRotation {
            supplier_id: req.supplier_id.clone(),
            nonce: req.nonce,
            new_payout: req.new_payout.clone(),
            new_muxed_id: req.new_muxed_id,
            new_pk: req.new_pk,
            proposed_at: now,
            effective_at,
        };

        env.storage().persistent().set(&rot_key, &pending);
        extend_persistent(&env, &rot_key);
        extend_persistent(&env, &sup_key);

        RotationProposed {
            supplier_id: req.supplier_id,
            nonce: req.nonce,
            new_payout: req.new_payout,
            new_muxed_id: req.new_muxed_id,
            effective_at,
        }
        .publish(&env);

        Ok(())
    }

    /// Cancel a pending rotation during the cooling-off period (admin only).
    /// Increments the supplier's rotation_nonce so the cancelled signature cannot be replayed.
    pub fn cancel_rotation(env: Env, supplier_id: Symbol) -> Result<(), Error> {
        let config = read_config(&env);
        config.admin.require_auth();
        extend_instance(&env);

        let rot_key = DataKey::PendingRotation(supplier_id.clone());
        let pending: PendingRotation = env
            .storage()
            .persistent()
            .get(&rot_key)
            .ok_or(Error::NoPendingRotation)?;

        let sup_key = DataKey::Supplier(supplier_id.clone());
        let mut supplier: Supplier = env
            .storage()
            .persistent()
            .get(&sup_key)
            .ok_or(Error::SupplierNotFound)?;

        supplier.rotation_nonce = supplier.rotation_nonce.saturating_add(1);
        env.storage().persistent().set(&sup_key, &supplier);
        extend_persistent(&env, &sup_key);
        env.storage().persistent().remove(&rot_key);

        RotationCancelled {
            supplier_id,
            cancelled_nonce: pending.nonce,
            next_nonce: supplier.rotation_nonce,
        }
        .publish(&env);

        Ok(())
    }

    /// Finalize a pending payout/key rotation once its cooling-off period has elapsed.
    pub fn finalize_rotation(env: Env, supplier_id: Symbol) -> Result<(), Error> {
        extend_instance(&env);

        let rot_key = DataKey::PendingRotation(supplier_id.clone());
        let pending: PendingRotation = env
            .storage()
            .persistent()
            .get(&rot_key)
            .ok_or(Error::NoPendingRotation)?;

        if env.ledger().timestamp() < pending.effective_at {
            return Err(Error::CooldownActive);
        }

        let sup_key = DataKey::Supplier(supplier_id.clone());
        let mut supplier: Supplier = env
            .storage()
            .persistent()
            .get(&sup_key)
            .ok_or(Error::SupplierNotFound)?;

        supplier.payout = pending.new_payout.clone();
        supplier.muxed_id = pending.new_muxed_id;
        supplier.pk = pending.new_pk;
        supplier.rotation_nonce = supplier.rotation_nonce.saturating_add(1);

        env.storage().persistent().set(&sup_key, &supplier);
        extend_persistent(&env, &sup_key);
        env.storage().persistent().remove(&rot_key);

        RotationFinalized {
            supplier_id,
            new_payout: pending.new_payout,
            new_muxed_id: pending.new_muxed_id,
            next_nonce: supplier.rotation_nonce,
        }
        .publish(&env);

        Ok(())
    }

    /// Deposit treasury tokens into the CounterSign contract.
    pub fn deposit(env: Env, from: Address, amount: i128) -> Result<(), Error> {
        from.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let config = read_config(&env);
        extend_instance(&env);

        let token_client = token::Client::new(&env, &config.token);
        token_client.transfer(&from, &env.current_contract_address(), &amount);

        TreasuryDeposited { from, amount }.publish(&env);
        Ok(())
    }

    /// Withdraw treasury tokens (admin only; bookkeepers are blocked).
    pub fn withdraw(env: Env, to: MuxedAddress, amount: i128) -> Result<(), Error> {
        let config = read_config(&env);
        config.admin.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        extend_instance(&env);

        let token_client = token::Client::new(&env, &config.token);
        token_client.transfer(&env.current_contract_address(), &to, &amount);

        TreasuryWithdrawn { to, amount }.publish(&env);
        Ok(())
    }

    // --- Read Views ---

    pub fn get_config(env: Env) -> Config {
        read_config(&env)
    }

    pub fn is_bookkeeper(env: Env, addr: Address) -> bool {
        env.storage()
            .persistent()
            .get(&DataKey::Bookkeeper(addr))
            .unwrap_or(false)
    }

    pub fn get_supplier(env: Env, supplier_id: Symbol) -> Option<Supplier> {
        env.storage()
            .persistent()
            .get(&DataKey::Supplier(supplier_id))
    }

    pub fn list_suppliers(env: Env) -> Vec<Supplier> {
        let ids: Vec<Symbol> = env
            .storage()
            .persistent()
            .get(&DataKey::SupplierIds)
            .unwrap_or_else(|| Vec::new(&env));
        let mut out = Vec::new(&env);
        for id in ids.iter() {
            if let Some(s) = env.storage().persistent().get(&DataKey::Supplier(id)) {
                out.push_back(s);
            }
        }
        out
    }

    pub fn get_approval(
        env: Env,
        supplier_id: Symbol,
        invoice_id: String,
    ) -> Option<InvoiceApproval> {
        env.storage()
            .persistent()
            .get(&DataKey::InvoiceApproval(supplier_id, invoice_id))
    }

    pub fn get_pending_rotation(env: Env, supplier_id: Symbol) -> Option<PendingRotation> {
        env.storage()
            .persistent()
            .get(&DataKey::PendingRotation(supplier_id))
    }

    pub fn is_invoice_paid(env: Env, supplier_id: Symbol, invoice_id: String) -> bool {
        env.storage()
            .persistent()
            .has(&DataKey::PaidInvoice(supplier_id, invoice_id))
    }

    pub fn treasury_balance(env: Env) -> i128 {
        let config = read_config(&env);
        let token_client = token::Client::new(&env, &config.token);
        token_client.balance(&env.current_contract_address())
    }
}

#[cfg(test)]
mod test;
