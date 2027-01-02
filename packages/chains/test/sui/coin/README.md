# Test coins

`test_coins.json` holds the two modules in `sources/`, built with the Sui CLI `mainnet-v1.86.1`. The issuer of `test_coin` freezes addresses on `FreezeList`, the issuer of `denylisted_coin` denies them on `DenyList` v2. Rebuild the file from this folder with:

```sh
sui move build --dump-bytecode-as-base64 | jq '{modules, dependencies}' > test_coins.json
```
