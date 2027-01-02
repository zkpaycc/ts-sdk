module test_coin::denylisted_coin;

use sui::coin;

const SUPPLY: u64 = 1_000_000_000_000_000;

public struct DENYLISTED_COIN has drop {}

#[allow(deprecated_usage)]
fun init(witness: DENYLISTED_COIN, ctx: &mut TxContext) {
    let (mut treasury, deny_cap, metadata) = coin::create_regulated_currency_v2(
        witness,
        6,
        b"DENY",
        b"Denylisted coin",
        b"",
        option::none(),
        true,
        ctx,
    );
    transfer::public_transfer(deny_cap, ctx.sender());
    transfer::public_transfer(treasury.mint(SUPPLY, ctx), ctx.sender());
    transfer::public_freeze_object(treasury);
    transfer::public_freeze_object(metadata);
}
