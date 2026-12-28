#[path = "test_vectors.rs"]
mod tv;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke},
    token::{Client as TokenClient, StellarAssetClient},
    Address, BytesN, Env, IntoVal, MuxedAddress, String, Symbol,
};

struct Fixture {
    env: Env,
    admin: Address,
    bookkeeper: Address,
    stranger: Address,
    supplier1: Address,
    supplier2: Address,
    attacker: Address,
    m1: MuxedAddress,
    m2: MuxedAddress,
    token_id: Address,
    contract_id: Address,
}

fn setup() -> Fixture {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_700_000_000);

    let admin = Address::generate(&env);
    let bookkeeper = Address::generate(&env);
    let stranger = Address::generate(&env);
    let supplier1 = Address::generate(&env);
    let supplier2 = Address::generate(&env);
    let attacker = Address::generate(&env);
    let token_admin = Address::generate(&env);
    let m1 = MuxedAddress::from_str(&env, tv::MUXED_1);
    let m2 = MuxedAddress::from_str(&env, tv::MUXED_2);

    let sac = env.register_stellar_asset_contract_v2(token_admin);
    let token_id = sac.address();
    assert_eq!(token_id, Address::from_str(&env, tv::TOKEN_ID));

    let contract_id = Address::from_str(&env, tv::CONTRACT_ID);
    env.register_at(&contract_id, CounterSignContract, (&admin, &token_id));

    // Mint 100,000 CSUSD to admin and deposit 50,000 CSUSD into treasury
    let sac_admin = StellarAssetClient::new(&env, &token_id);
    sac_admin.mint(&admin, &100_000_0000000);

    let client = CounterSignContractClient::new(&env, &contract_id);
    client.deposit(&admin, &50_000_0000000);
    client.set_bookkeeper(&bookkeeper, &true);

    // Register supplier acme_uk with PK1, M1 (muxed_id 1001), 3600s cooldown
    client.register_supplier(
        &Symbol::new(&env, "acme_uk"),
        &String::from_str(&env, "Acme Components UK Ltd"),
        &BytesN::from_array(&env, &tv::PK1),
        &m1,
        &1001,
        &3600,
    );

    Fixture {
        env,
        admin,
        bookkeeper,
        stranger,
        supplier1,
        supplier2,
        attacker,
        m1,
        m2,
        token_id,
        contract_id,
    }
}

fn make_inv1(f: &Fixture) -> Invoice {
    Invoice {
        supplier_id: Symbol::new(&f.env, "acme_uk"),
        invoice_id: String::from_str(&f.env, "INV-2026-001"),
        token: f.token_id.clone(),
        amount: 2_500_0000000,
        recipient: f.m1.clone(),
        muxed_id: 1001,
        expiry: 1_700_010_000,
    }
}

fn approve_inv(client: &CounterSignContractClient, inv: &Invoice, max_amount: i128, expiry: u64) {
    client.approve_invoice(&inv.supplier_id, &inv.invoice_id, &max_amount, &expiry);
}

#[test]
fn test_happy_path_pay_by_admin() {
    let f = setup();
    let client = CounterSignContractClient::new(&f.env, &f.contract_id);
    let token = TokenClient::new(&f.env, &f.token_id);

    let inv = make_inv1(&f);
    let sig = BytesN::from_array(&f.env, &tv::SIG_INV1);
    approve_inv(&client, &inv, 2_500_0000000, 1_700_010_000);

    assert!(!client.is_invoice_paid(&inv.supplier_id, &inv.invoice_id));
    assert!(client.get_approval(&inv.supplier_id, &inv.invoice_id).is_some());
    client.pay(&f.admin, &inv, &sig);

    assert!(client.is_invoice_paid(&inv.supplier_id, &inv.invoice_id));
    assert!(client.get_approval(&inv.supplier_id, &inv.invoice_id).is_none());
    assert_eq!(token.balance(&f.supplier1), 2_500_0000000);
    assert_eq!(client.treasury_balance(), 47_500_0000000);
}

#[test]
fn test_happy_path_pay_by_bookkeeper() {
    let f = setup();
    let client = CounterSignContractClient::new(&f.env, &f.contract_id);
    let token = TokenClient::new(&f.env, &f.token_id);

    let inv = Invoice {
        supplier_id: Symbol::new(&f.env, "acme_uk"),
        invoice_id: String::from_str(&f.env, "INV-2026-002"),
        token: f.token_id.clone(),
        amount: 1_250_0000000,
        recipient: f.m1.clone(),
        muxed_id: 1001,
        expiry: 1_700_010_000,
    };
    let sig = BytesN::from_array(&f.env, &tv::SIG_INV2);
    approve_inv(&client, &inv, 1_500_0000000, 1_700_010_000);

    assert!(client.is_bookkeeper(&f.bookkeeper));
    client.pay(&f.bookkeeper, &inv, &sig);

    assert!(client.is_invoice_paid(&inv.supplier_id, &inv.invoice_id));
    assert_eq!(token.balance(&f.supplier1), 1_250_0000000);
    assert_eq!(client.treasury_balance(), 48_750_0000000);
}

#[test]
fn test_missing_buyer_approval_rejected() {
    let f = setup();
    let client = CounterSignContractClient::new(&f.env, &f.contract_id);

    let inv = make_inv1(&f);
    let sig = BytesN::from_array(&f.env, &tv::SIG_INV1);

    // Valid supplier ML-DSA-44 signature, but buyer never approved this invoice
    let res = client.try_pay(&f.bookkeeper, &inv, &sig);
    assert_eq!(res, Err(Ok(Error::ApprovalRequired)));
    assert!(!client.is_invoice_paid(&inv.supplier_id, &inv.invoice_id));
}

#[test]
fn test_amount_exceeds_buyer_approval_cap_rejected() {
    let f = setup();
    let client = CounterSignContractClient::new(&f.env, &f.contract_id);

    let inv = make_inv1(&f); // 2,500 CSUSD
    let sig = BytesN::from_array(&f.env, &tv::SIG_INV1);
    // Buyer only approved up to 1,000 CSUSD
    approve_inv(&client, &inv, 1_000_0000000, 1_700_010_000);

    let res = client.try_pay(&f.bookkeeper, &inv, &sig);
    assert_eq!(res, Err(Ok(Error::ExceedsApprovedCap)));
    assert!(!client.is_invoice_paid(&inv.supplier_id, &inv.invoice_id));
    assert!(client.get_approval(&inv.supplier_id, &inv.invoice_id).is_some());
}

#[test]
fn test_expired_buyer_approval_rejected() {
    let f = setup();
    let client = CounterSignContractClient::new(&f.env, &f.contract_id);

    let inv = make_inv1(&f);
    let sig = BytesN::from_array(&f.env, &tv::SIG_INV1);
    approve_inv(&client, &inv, 2_500_0000000, 1_700_000_500);

    // Advance ledger past buyer approval expiry while invoice itself is still valid
    f.env.ledger().set_timestamp(1_700_000_501);
    let res = client.try_pay(&f.bookkeeper, &inv, &sig);
    assert_eq!(res, Err(Ok(Error::ApprovalExpired)));
}

#[test]
fn test_revoked_buyer_approval_rejected() {
    let f = setup();
    let client = CounterSignContractClient::new(&f.env, &f.contract_id);

    let inv = make_inv1(&f);
    let sig = BytesN::from_array(&f.env, &tv::SIG_INV1);
    approve_inv(&client, &inv, 2_500_0000000, 1_700_010_000);
    assert_eq!(
        client.get_approval(&inv.supplier_id, &inv.invoice_id),
        Some(InvoiceApproval {
            max_amount: 2_500_0000000,
            expiry: 1_700_010_000,
            active: true,
        })
    );

    client.revoke_approval(&inv.supplier_id, &inv.invoice_id);
    assert!(client.get_approval(&inv.supplier_id, &inv.invoice_id).is_none());

    let res = client.try_pay(&f.bookkeeper, &inv, &sig);
    assert_eq!(res, Err(Ok(Error::ApprovalRequired)));
}

#[test]
fn test_consumed_approval_cannot_be_reused() {
    let f = setup();
    let client = CounterSignContractClient::new(&f.env, &f.contract_id);

    let inv = make_inv1(&f);
    let sig = BytesN::from_array(&f.env, &tv::SIG_INV1);
    approve_inv(&client, &inv, 3_000_0000000, 1_700_010_000);

    client.pay(&f.bookkeeper, &inv, &sig);
    assert!(client.get_approval(&inv.supplier_id, &inv.invoice_id).is_none());

    // Replaying payment fails with InvoiceAlreadyPaid
    assert_eq!(
        client.try_pay(&f.bookkeeper, &inv, &sig),
        Err(Ok(Error::InvoiceAlreadyPaid))
    );
    // Attempting to re-approve an already paid invoice fails with InvoiceAlreadyPaid
    assert_eq!(
        client.try_approve_invoice(&inv.supplier_id, &inv.invoice_id, &3_000_0000000, &1_700_020_000),
        Err(Ok(Error::InvoiceAlreadyPaid))
    );
}

#[test]
#[should_panic(expected = "Error(Crypto, InvalidInput)")]
fn test_tampered_recipient_rejected() {
    let f = setup();
    let client = CounterSignContractClient::new(&f.env, &f.contract_id);

    let mut inv = make_inv1(&f);
    approve_inv(&client, &inv, 2_500_0000000, 1_700_010_000);
    // Attacker swaps payout address to attacker address while reusing supplier signature
    inv.recipient = MuxedAddress::from(&f.attacker);
    let sig = BytesN::from_array(&f.env, &tv::SIG_INV1);

    client.pay(&f.bookkeeper, &inv, &sig);
}

#[test]
#[should_panic(expected = "Error(Crypto, InvalidInput)")]
fn test_tampered_amount_rejected() {
    let f = setup();
    let client = CounterSignContractClient::new(&f.env, &f.contract_id);

    let mut inv = make_inv1(&f);
    approve_inv(&client, &inv, 30_000_0000000, 1_700_010_000);
    // Attacker inflates invoice amount
    inv.amount = 25_000_0000000;
    let sig = BytesN::from_array(&f.env, &tv::SIG_INV1);

    client.pay(&f.bookkeeper, &inv, &sig);
}

#[test]
fn test_replayed_invoice_rejected() {
    let f = setup();
    let client = CounterSignContractClient::new(&f.env, &f.contract_id);

    let inv = make_inv1(&f);
    let sig = BytesN::from_array(&f.env, &tv::SIG_INV1);
    approve_inv(&client, &inv, 2_500_0000000, 1_700_010_000);

    client.pay(&f.admin, &inv, &sig);
    let replay = client.try_pay(&f.admin, &inv, &sig);
    assert_eq!(replay, Err(Ok(Error::InvoiceAlreadyPaid)));
}

#[test]
fn test_expired_invoice_rejected() {
    let f = setup();
    let client = CounterSignContractClient::new(&f.env, &f.contract_id);

    let inv = make_inv1(&f);
    approve_inv(&client, &inv, 2_500_0000000, 1_700_020_000);
    f.env.ledger().set_timestamp(1_700_010_001);
    let sig = BytesN::from_array(&f.env, &tv::SIG_INV1);

    let res = client.try_pay(&f.admin, &inv, &sig);
    assert_eq!(res, Err(Ok(Error::InvoiceExpired)));
}

#[test]
#[should_panic(expected = "Error(Crypto, InvalidInput)")]
fn test_wrong_context_cross_action_rejected() {
    let f = setup();
    let client = CounterSignContractClient::new(&f.env, &f.contract_id);

    let inv = make_inv1(&f);
    approve_inv(&client, &inv, 2_500_0000000, 1_700_010_000);
    // Signature was created over the exact invoice payload, but with ROTATION_CONTEXT!
    let wrong_ctx_sig = BytesN::from_array(&f.env, &tv::SIG_INV1_WRONG_CTX);

    client.pay(&f.admin, &inv, &wrong_ctx_sig);
}

#[test]
fn test_stranger_cannot_pay_and_bookkeeper_blocked_from_admin_actions() {
    let f = setup();
    let client = CounterSignContractClient::new(&f.env, &f.contract_id);

    // 1. Unauthorized stranger cannot call pay
    let inv = make_inv1(&f);
    let sig = BytesN::from_array(&f.env, &tv::SIG_INV1);
    approve_inv(&client, &inv, 2_500_0000000, 1_700_010_000);
    let res = client.try_pay(&f.stranger, &inv, &sig);
    assert_eq!(res, Err(Ok(Error::Unauthorized)));

    // 2. Bookkeeper auth alone CANNOT call withdraw, register_supplier, or approve_invoice
    let bookkeeper_only_withdraw = client
        .mock_auths(&[MockAuth {
            address: &f.bookkeeper,
            invoke: &MockAuthInvoke {
                contract: &f.contract_id,
                fn_name: "withdraw",
                args: (MuxedAddress::from(&f.bookkeeper), 1_000_0000000i128).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .try_withdraw(&MuxedAddress::from(&f.bookkeeper), &1_000_0000000);
    assert!(bookkeeper_only_withdraw.is_err());

    let bookkeeper_only_approve = client
        .mock_auths(&[MockAuth {
            address: &f.bookkeeper,
            invoke: &MockAuthInvoke {
                contract: &f.contract_id,
                fn_name: "approve_invoice",
                args: (
                    Symbol::new(&f.env, "acme_uk"),
                    String::from_str(&f.env, "INV-2026-999"),
                    5_000_0000000i128,
                    1_700_010_000u64,
                )
                    .into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .try_approve_invoice(
            &Symbol::new(&f.env, "acme_uk"),
            &String::from_str(&f.env, "INV-2026-999"),
            &5_000_0000000,
            &1_700_010_000,
        );
    assert!(bookkeeper_only_approve.is_err());

    let bookkeeper_only_register = client
        .mock_auths(&[MockAuth {
            address: &f.bookkeeper,
            invoke: &MockAuthInvoke {
                contract: &f.contract_id,
                fn_name: "register_supplier",
                args: (
                    Symbol::new(&f.env, "rogue"),
                    String::from_str(&f.env, "Rogue Ltd"),
                    BytesN::from_array(&f.env, &tv::PK2),
                    MuxedAddress::from(&f.attacker),
                    9999u64,
                    0u64,
                )
                    .into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .try_register_supplier(
            &Symbol::new(&f.env, "rogue"),
            &String::from_str(&f.env, "Rogue Ltd"),
            &BytesN::from_array(&f.env, &tv::PK2),
            &MuxedAddress::from(&f.attacker),
            &9999,
            &0,
        );
    assert!(bookkeeper_only_register.is_err());
}

#[test]
#[should_panic(expected = "Error(Crypto, InvalidInput)")]
fn test_forged_rotation_rejected() {
    let f = setup();
    let client = CounterSignContractClient::new(&f.env, &f.contract_id);

    let rot0 = RotationRequest {
        supplier_id: Symbol::new(&f.env, "acme_uk"),
        nonce: 0,
        new_payout: f.m2.clone(),
        new_muxed_id: 2002,
        new_pk: BytesN::from_array(&f.env, &tv::PK2),
        expiry: 1_700_010_000,
    };
    // Signed by PK2 (wrong key) instead of current supplier key PK1
    let forged_sig = BytesN::from_array(&f.env, &tv::SIG_ROT0_FORGED);
    client.propose_rotation(&rot0, &forged_sig);
}

#[test]
fn test_rotation_cooldown_cancel_and_finalize_lifecycle() {
    let f = setup();
    let client = CounterSignContractClient::new(&f.env, &f.contract_id);
    let token = TokenClient::new(&f.env, &f.token_id);
    let sup_id = Symbol::new(&f.env, "acme_uk");

    // 1. Propose valid rotation (nonce 0) signed by PK1
    let rot0 = RotationRequest {
        supplier_id: sup_id.clone(),
        nonce: 0,
        new_payout: f.m2.clone(),
        new_muxed_id: 2002,
        new_pk: BytesN::from_array(&f.env, &tv::PK2),
        expiry: 1_700_010_000,
    };
    client.propose_rotation(&rot0, &BytesN::from_array(&f.env, &tv::SIG_ROT0));

    let pending = client.get_pending_rotation(&sup_id).unwrap();
    assert_eq!(pending.effective_at, 1_700_003_600);

    // 2. Finalize before cooldown must fail with CooldownActive
    assert_eq!(
        client.try_finalize_rotation(&sup_id),
        Err(Ok(Error::CooldownActive))
    );

    // 3. Buyer admin cancels rotation during cooling-off period
    client.cancel_rotation(&sup_id);
    assert!(client.get_pending_rotation(&sup_id).is_none());
    assert_eq!(client.get_supplier(&sup_id).unwrap().rotation_nonce, 1);

    // 4. Replaying cancelled nonce-0 rotation must fail with InvalidRotationNonce
    assert_eq!(
        client.try_propose_rotation(&rot0, &BytesN::from_array(&f.env, &tv::SIG_ROT0)),
        Err(Ok(Error::InvalidRotationNonce))
    );

    // 5. Re-propose with nonce 1 signed by PK1
    let rot1 = RotationRequest {
        supplier_id: sup_id.clone(),
        nonce: 1,
        new_payout: f.m2.clone(),
        new_muxed_id: 2002,
        new_pk: BytesN::from_array(&f.env, &tv::PK2),
        expiry: 1_700_010_000,
    };
    client.propose_rotation(&rot1, &BytesN::from_array(&f.env, &tv::SIG_ROT1));

    // 6. Advance ledger timestamp past cooldown and finalize
    f.env.ledger().set_timestamp(1_700_003_600);
    client.finalize_rotation(&sup_id);

    let updated = client.get_supplier(&sup_id).unwrap();
    assert_eq!(updated.payout, f.m2);
    assert_eq!(updated.muxed_id, 2002);
    assert_eq!(updated.pk, BytesN::from_array(&f.env, &tv::PK2));
    assert_eq!(updated.rotation_nonce, 2);

    // 7. New key (PK2) signs invoice to new payout (M2) with buyer approval -> succeeds!
    let inv3 = Invoice {
        supplier_id: sup_id.clone(),
        invoice_id: String::from_str(&f.env, "INV-2026-003"),
        token: f.token_id.clone(),
        amount: 900_0000000,
        recipient: f.m2.clone(),
        muxed_id: 2002,
        expiry: 1_700_020_000,
    };
    approve_inv(&client, &inv3, 1_000_0000000, 1_700_020_000);
    client.pay(&f.bookkeeper, &inv3, &BytesN::from_array(&f.env, &tv::SIG_INV3_NEW_KEY));
    assert_eq!(token.balance(&f.supplier2), 900_0000000);
}

#[test]
#[should_panic(expected = "Error(Crypto, InvalidInput)")]
fn test_old_key_rejected_after_rotation() {
    let f = setup();
    let client = CounterSignContractClient::new(&f.env, &f.contract_id);
    let sup_id = Symbol::new(&f.env, "acme_uk");

    let rot0 = RotationRequest {
        supplier_id: sup_id.clone(),
        nonce: 0,
        new_payout: f.m2.clone(),
        new_muxed_id: 2002,
        new_pk: BytesN::from_array(&f.env, &tv::PK2),
        expiry: 1_700_010_000,
    };
    client.propose_rotation(&rot0, &BytesN::from_array(&f.env, &tv::SIG_ROT0));
    f.env.ledger().set_timestamp(1_700_003_600);
    client.finalize_rotation(&sup_id);

    // Old key PK1 tries to sign invoice after rotation -> must panic!
    let inv4 = Invoice {
        supplier_id: sup_id,
        invoice_id: String::from_str(&f.env, "INV-2026-004"),
        token: f.token_id.clone(),
        amount: 900_0000000,
        recipient: f.m2.clone(),
        muxed_id: 2002,
        expiry: 1_700_020_000,
    };
    approve_inv(&client, &inv4, 1_000_0000000, 1_700_020_000);
    client.pay(&f.admin, &inv4, &BytesN::from_array(&f.env, &tv::SIG_INV4_OLD_KEY));
}

#[test]
fn test_inactive_supplier_and_muxed_id_mismatch() {
    let f = setup();
    let client = CounterSignContractClient::new(&f.env, &f.contract_id);
    let sup_id = Symbol::new(&f.env, "acme_uk");

    // Pause supplier
    client.set_supplier_active(&sup_id, &false);
    let inv = make_inv1(&f);
    assert_eq!(
        client.try_pay(&f.admin, &inv, &BytesN::from_array(&f.env, &tv::SIG_INV1)),
        Err(Ok(Error::SupplierInactive))
    );

    // Registering a muxed address with mismatched muxed_id fails
    let bad_reg = client.try_register_supplier(
        &Symbol::new(&f.env, "bad_mux"),
        &String::from_str(&f.env, "Bad Mux Ltd"),
        &BytesN::from_array(&f.env, &tv::PK2),
        &f.m2, // embedded id is 2002
        &9999, // mismatched!
        &60,
    );
    assert_eq!(bad_reg, Err(Ok(Error::MuxedIdMismatch)));
}

#[test]
fn test_views_and_admin_withdraw() {
    let f = setup();
    let client = CounterSignContractClient::new(&f.env, &f.contract_id);
    let token = TokenClient::new(&f.env, &f.token_id);

    let cfg = client.get_config();
    assert_eq!(cfg.admin, f.admin);
    assert_eq!(cfg.token, f.token_id);
    assert_eq!(client.list_suppliers().len(), 1);
    assert_eq!(client.treasury_balance(), 50_000_0000000);

    client.withdraw(&MuxedAddress::from(&f.admin), &10_000_0000000);
    assert_eq!(client.treasury_balance(), 40_000_0000000);
    assert_eq!(token.balance(&f.admin), 60_000_0000000);
}
