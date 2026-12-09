# Do online prices differ from shelf prices? (AH, Jumbo, Lidl, Dirk, Vomar)

Researched 2026-12-09. Method: a handful of web searches and page fetches, plus the project's own measurements in
`notes/connectors.md` and `notes/checkjebon.md` (session scratchpad, not in the repo). Where a source could not be read
(AH's site returned HTTP 403 to the fetcher; Jumbo, Lidl and Vomar policy pages were not retrieved), that is said below
rather than filled in.

**Evidence labels.** *Chain claim* = the chain's own page. *Independent* = Consumentenbond or similar measurement.
*Project* = what we observed from the APIs. *Snippet* = seen only in a search-result summary, not read on the page.
*Unknown* = no source found.

## Short answer

| Chain | Online/app price differs from shelf price? | How much | Confidence | Main source |
| --- | --- | --- | --- | --- |
| Albert Heijn | Regular price: no evidence of a difference (national price assumed). Bonus: mostly the same national Bonus, but some Bonus items are store-only and AH has online-only bundles. Bonus card needed for the Bonus price | Unknown for the regular price. Offers: a subset differs | Low to medium. No AH statement or study read directly | [AH help text (snippet)](https://www.ah.nl/klantenservice/online-bestellen); project API data (`promotionType` NATIONAL vs AHONLINE) |
| Jumbo | Yes, between branches. Independent study found 3 to 4 price levels per branch, driven by local competition. The same levels apply online, by pickup or delivery branch | Up to about 3x on single items (Dreft 1.99 vs 5.53); A-brand baskets differ by a few percent by level | Medium for the existence of branch levels (independent, but 2018 and 2020 data). Unknown for which level our data reflects and for today's numbers | [Consumentenbond 2018](https://www.consumentenbond.nl/nieuws/2018/ene-jumbo-duurder-dan-de-andere), [2020](https://www.consumentenbond.nl/nieuws/2020/jumbo-goedkoopst-maar-niet-overal-lage-prijzen) |
| Lidl | Regular shelf price: unknown. Lidl NL has no grocery webshop, so "online" means the website's offer pages. Lidl Plus prices are app-only | Lidl Plus price: observed on 25 of 59 offer cards, e.g. 4.49 vs 5.99 regular | Medium for Lidl Plus (project data). Low for national uniformity (only a German slogan found) | Project data; [Lidl DE "Ein Land, ein Preis" (snippet)](https://www.lidl.de/c/dauerhaft-guenstige-preise-fuer-alle/s10101196) |
| Dirk | Chain says everyone gets the same prices, with no card or app deals. Per-branch pricing: no source says yes or no. The site prices every user at internal store id 66 | Unknown | Medium that there are no app/loyalty prices (chain claim). Low that prices are identical in all branches | [dirk.nl/prijsprincipes](https://www.dirk.nl/prijsprincipes) |
| Vomar | Unknown. No chain statement, study or API found on branch or online differences | Unknown | Very low | None found |

## Evidence by chain

### Albert Heijn

- Project (anonymous token): the mobile API returns national prices and national Bonus only. No personal Bonus is
  visible. `priceBeforeBonus` is always present (the regular shelf price).
- Project: offers carry `promotionType` of `NATIONAL` or `AHONLINE`, and `discountLabels` of `DISCOUNT_BUNDLE`
  ("pakketkorting") are online-only bundles (`AHOO`). Those are not in-store offers.
- Snippet from AH help pages: Bonus prices also apply online if the Bonus card is linked to the account; "Sommige
  Bonusartikelen zijn alleen in de winkel verkrijgbaar en niet online"; some promotions are based on the shopper's
  own store. I could not open the page to confirm the wording (HTTP 403).
- Anecdote only: one 2023 complaint describes a lower online/app price than the folder and shelf price
  ([Test-Aankoop](https://www.test-aankoop.be/klagen/publieke-klachten/drie-verschillende-prijzen/CPTBE01839245-28)).
  Not systematic.
- Independent, different issue: the Consumentenbond found AH's till price differed from the shelf price on 22 of 90
  sampled promotions ([DutchNews](https://www.dutchnews.nl/news/2022/10/check-your-receipt-jumbo-and-ah-often-fail-to-charge-the-right-price/),
  [Consumentenbond 2022](https://www.consumentenbond.nl/nieuws/2022/supermarkten-vaak-in-de-fout-met-prijzen-van-aanbiedingen)).
  This is shelf vs till, not online vs store, but it shows even the shelf label is not a perfect reference.
- Delivery fees and minimum-order fees were not found. Unknown whether delivery adds a per-item markup (nothing
  suggests it).

### Jumbo

- Independent (Consumentenbond, Dec 2017 survey, published 2018): Jumbo used three price levels; 54% of stores on the
  highest, 32% middle, 14% lowest. The level is mainly set by nearby competition; Friesland, Groningen and Limburg
  are mostly the pricier kind. The same article says the differences also apply online, depending on which store the
  customer picks up from or has delivered from ([source](https://www.consumentenbond.nl/nieuws/2018/ene-jumbo-duurder-dan-de-andere)).
- Independent (January 2020, 150+ A-brand products, 680 stores): Jumbo is cheapest in only 16% of its stores (110 of
  680); 44% are above average; four price levels now. Example: Dreft 1050 g costs 1.99 in Utrecht and 5.53 in
  Groningen ([2020 article](https://www.consumentenbond.nl/nieuws/2020/jumbo-goedkoopst-maar-niet-overal-lage-prijzen),
  [prijspeiling](https://www.consumentenbond.nl/test/voeding-gezondheid/prijspeiling-supermarkten)).
- Caveat: these are 2018 and 2020 measurements; I found no newer branch-level study.
- Project: the Checkjebon Jumbo data and the Jumbo website price come from one default context. We do not know which
  price level that is. A user in a different region may see higher or lower shelf prices.
- Till-vs-shelf offer errors at Jumbo: 31 of 90 in 2022, and the Consumentenbond reported new errors in 2026
  (search summaries only; not read).

### Lidl

- Project: Lidl NL sells no groceries online. The "online" price is the weekly offers page, which carries the in-store
  period (`storeStartDate`/`storeEndDate`) and is about the shelf price for that week.
- Project: prices sit under `regionsPrices["1"]`. The key suggests a region concept, but only region "1" was seen.
  Whether other regions exist or differ is unknown.
- Project: `currentLidlPlusPrice` is a separate Lidl Plus price (25 of 59 cards, e.g. kiwi 750 g 5.99 regular, 4.49
  with Lidl Plus). It needs the Lidl Plus app at the till. Treat it as a card price, not a shelf price.
- Chain claim for Germany only: "Ein Land, ein Preis, eine App" (snippet). No Dutch statement found, so national
  uniformity in NL is plausible but unverified.
- Checkjebon's Lidl feed is third party (boodschaapje.nl), with truncated names and suspect prices (0.01, 1000 ml for
  0.75); issue #24 also reports zero Lidl price changes between 10 Sep and 7 Nov (see below). Low reliability.
- Lidl was excluded from the Consumentenbond A-brand surveys because it sells few A-brands.

### Dirk

- Chain claim ([prijsprincipes](https://www.dirk.nl/prijsprincipes)): "iedereen [kan] profiteren van dezelfde lage
  prijzen"; "Geen klantenkaart of andere poespas". It contrasts itself with chains whose offers need a card or app.
  So no loyalty or app-only prices. The page does not say whether prices are the same in every branch.
- Project: the Dirk website and gateway price everything with `storeId: 66`, the id in the site's own front-end
  config. 66 is not among the 137 branch numbers. Querying other ids (3026, 36, 1) returned identical prices
  to each other but different from 66, without Offers, so unknown ids appear to fall back to a default list price.
  That test cannot show whether real branches differ; it only shows we cannot select a branch by number.
- Third-party claim, not verified: shelly-nas/supermarket-scraper states "prices are the same in every store".
- Independent: no Dirk branch-level study found; the Consumentenbond reports Dirk only as a chain average (4% cheaper
  in the 2020 A-brand peiling; 13% below average on produce in summer 2026,
  [peiling](https://www.consumentenbond.nl/voedingstests/prijspeiling-groente-en-fruit)).
- Answer to "does Dirk set prices per branch?": **unknown**. Evidence leans to a single national price (the
  equal-prices-for-everyone wording, the website pricing everyone at one id, the scraper's claim), but nothing rules
  out local deviations. Shelf checks in several branches would be the only proof.

### Vomar

- No chain page, API observation or independent study on branch or online price differences was found. Folderz
  (aggregator, snippet) says some offers are store-only, which is the only hint. Whether Vomar has any online
  ordering that we could compare against is also unconfirmed.
- Independent: chain averages only (4% cheaper in 2020; 7% below average on produce in 2026). Vomar was also the worst
  chain in one 2022 shelf-vs-till offer check (18% wrong), then removed paper offer cards (search summary).
- Checkjebon coverage (project): 887 Vomar products (AH 16,173; Jumbo 15,040; Dirk 7,438), 42% of them with no size
  string, names abbreviated and lower-case. Very partial; it is not a catalogue of the shelf.
- Staleness: [Checkjebon issue #24](https://github.com/supermarkt/checkjebon/issues/24) (open, no maintainer
  response) reports Dirk, Hoogvliet, DekaMarkt and Vomar unchanged in every weekly copy from 20 Jul to 14 Sep 2026.
  Commenter jvondermans later reports no price changes for Lidl (and Plus) from 10 Sep to 7 Nov 2026, with an example
  of a Plus price 0.90 in the data against 0.69 on the site. The issue also says AH was identical across copies in a
  November window; the year in that report is ambiguous (the text reads 2025), so do not rely on it. Jumbo appears
  to update normally. We have not re-checked these claims ourselves. Vomar and Dirk staleness for December is
  therefore **likely but unverified here**; a diff of two recent commits would settle it.

## Cross-cutting points

- **Offers online vs in store.** AH has online-only bundles and a few store-only Bonus items (project and snippet).
  Dirk's offers have no card condition (chain claim). Lidl Plus offers need the app. For Jumbo and Vomar, no source
  found.
- **Delivery or online markups.** No source found showing a systematic per-item online markup at any of the five
  chains. Delivery fees are charged separately and are outside this app's price model. Note the Consumentenbond
  (2018) says Jumbo's regional levels carry over to online orders, which is a different effect.
- **Shelf vs till.** The Consumentenbond's offer checks (2022: Jumbo 31/90, AH 22/90, Vomar 18% of cards) show that
  even the in-store label can differ from what is charged. Search summaries; the Jumbo and Vomar figures were not
  read in full.
- **Untested here:** any physical shelf check. Everything about "the shelf" is inferred from reports, not measured.

## What this means for the app

1. **Label the price source.** Every price the app shows is an online or website price (or a third-party copy of it).
   A short per-chain "online price" label, or one note in the price UI, is warranted, rather than any claim of
   equality with the shelf.
2. **Jumbo needs the strongest disclaimer.** Branch levels are independently documented and also drive online prices.
   Tell the user the Jumbo price may differ from their nearest branch, and show Jumbo-vs-others differences with some
   tolerance. A Home branch cannot fix this unless the connector can select a branch (not investigated).
3. **Lidl Plus prices are card prices.** Tag them (already planned in #28) so a user without the app does not see them
   as the shelf price. Also warn that Lidl catalogue data is third party and noisy.
4. **Dirk: keep storeId 66, say it plainly.** The wording should be "as published on dirk.nl", not "verified for your
   branch". Revisit if anyone finds branch deviations.
5. **AH: show Bonus as card-dependent**, exclude `AHONLINE`/`AHOO` bundles from in-store comparisons (already in the
   connector notes), and note that a few Bonus items are store-only.
6. **Vomar: label as unverified and possibly stale.** Few products, partial coverage, and the dataset may not have
   updated since July. Hand-entered prices (#21) are the reliable route for Vomar; consider showing the data's age.
7. **Show data age per chain** where possible (commit date for Checkjebon), since staleness is a bigger and better
   evidenced problem than online-vs-shelf for Dirk, Vomar and Lidl.

## Gaps worth closing

- Read AH's, Jumbo's and Vomar's own help pages on online vs store pricing (AH blocked the fetcher).
- Diff two recent Checkjebon commits per chain to confirm which are stale today.
- A one-off physical or phone check of 10 items in 2 or 3 branches of Dirk and Jumbo would answer the per-branch
  question for the chain this app can least resolve from documents.
