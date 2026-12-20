# What the Stores' terms and the law say about sharing the Connectors

Researched 2026-12-20 for [#85](https://github.com/yendenikhil/nl-shopping-assist-mk1/issues/85). Every source below was
read on that date. Method: the Stores' own terms and `robots.txt`, the legislation, the judgments themselves, and the
GitHub repos of comparable projects. No Store API was called and no Connector was run. Where a page refused automated
reading it was left alone, and that is said.

This is background for a decision, not legal advice. No lawyer has looked at it.

**Labels.** *Settled* = follows from a statute or from a ruling of the highest court on that point. *Arguable* = there is
authority, but not on these facts, or it points both ways. *Not found* = looked for, nothing read that answers it.

## Short answer

- **Two of the four Stores forbid it in their terms.** Jumbo and Dirk both prohibit robots, scraping, and any tool meant
  to take over information from the site or app. Albert Heijn's terms (the 2024 edition, the newest that could be read)
  do not mention robots, forbid reverse engineering the app, and allow copying for personal use but not publishing. No
  terms of use were found for Vomar. No `robots.txt` that could be read disallows what the Connectors ask for.
- **Those terms probably do not bind someone who never accepted them.** In the main Dutch appeal ruling on this, a price
  comparison site that scraped Ryanair was not bound by terms merely linked on the page. That ruling leans on the data
  being unprotected, so it is strong support rather than a guarantee.
- **Whether the Stores have a database right in their own catalogue is the real question, and it is open.** Investment in
  *creating* data does not count, and Dutch courts have refused protection to an airline's flight data, estate agents'
  listings, and two webshops' product data. No ruling on a supermarket was found.

| Act | Where it stands | What drives the risk |
| --- | --- | --- |
| Publishing the code | Lowest of the fetching-related acts. *Arguable*, with good support | What the code is built to get around, and how it presents itself. The AH Connector presents itself as AH's iPhone app |
| A household fetching for itself | *Arguable*. The law gives **no** private-use exception for an electronic database (*settled*) | The weekly refresh takes the whole range of AH, Dirk and Vomar, not a few products |
| Publishing a file with prices | Highest. *Arguable* | It is the act database law is aimed at, and AH's, Jumbo's and Dirk's terms all exclude it. Checkjebon has nevertheless done it in public since 2022 |
| Publishing only links between Stores' product ids | Low. *Arguable*, with good support | Ids are data the Stores created, and the link itself is the households' own work. Names, prices and descriptions would change the answer |
| Recorded Store answers in the tests | Small and separate. *Arguable* | Not the prices, but about 14 AH product descriptions and a copy of AH's block page |

**Comparable projects:** no takedown, letter or lawsuit against a Dutch supermarket project was found. Every repo
checked is still up. What stopped projects was technical: changed or removed APIs and blocks.

## 1. What each Store says

| Store | Terms | Automated access | Copying and reuse | The app | `robots.txt` |
| --- | --- | --- | --- | --- | --- |
| AH | Read: edition of October 2024. Current page not readable | Not mentioned | No publishing or copying "behalve voor persoonlijk gebruik" | No decompiling or reverse engineering | Not readable |
| Jumbo | Read: edition of 19 May 2026 | Prohibited | No copying or publishing at all | Covered by the same clause | No line for `/api/` |
| Dirk | Read: current page | Prohibited | No copying or publishing at all | Covered by the same clause | Everything allowed |
| Vomar | None found | - | - | - | Everything allowed |

### Albert Heijn

- `www.ah.nl` answered an automated request for `robots.txt` with HTTP 403 and a page titled "Toegang geblokkeerd", so
  neither that file nor the [current terms](https://www.ah.nl/algemene-voorwaarden) were read.
- The [October 2024 edition](https://static.ah.nl/binaries/ah/content/assets/ah-nl/core/legal/algemene-voorwaarden/alg-vw-ah-2024-10-04.pdf)
  is on AH's public file server. It may have been replaced since.
- Website (part II, article 14): without prior permission it is not allowed to make the information "openbaar te maken, te
  verveelvoudigen en/of te bewerken, behalve voor persoonlijk gebruik". Part III, article 4 says the same of the app and
  its services.
- App (part III, article 1): "U mag de AH app niet deassembleren, decompileren of onderwerpen aan reverse engineering."
  These terms apply to "het gebruik van de applicatie" and to everything offered through it.
- Parts II and III contain nothing on robots, scraping or databases. Whether a later edition adds it: *not found*.

### Jumbo

- [Terms of 19 May 2026](https://www.jumbo.com/dam/service/jumbo-extra/20260519-Algemene-en-aanvullende-voorwaarden-Jumbo-B2C.pdf),
  part II, article 9.3. The site and apps may not be copied or published in any form, in whole or in part, "voor zover
  dwingend recht" does not say otherwise. Also prohibited:
  - retrieving and reusing a substantial part of the content, or repeatedly and systematically retrieving and reusing
    insubstantial parts;
  - using "enige soft- en/of hardware matige tools" aimed at taking over information accessible through the site or apps,
    or to "spideren, scrapen, doorzoeken" them by robots or otherwise.
- The definitions name the database right (databankrecht) among the rights Jumbo reserves.
- Article 11, the penalty for misuse: blocking or removing the Mijn Jumbo account, and for repeated misuse a blacklist.
- [`robots.txt`](https://www.jumbo.com/robots.txt) disallows keyword search pages, the basket, account and order pages.
  There is no line for `/api/`. This matches ADR-0006. (Read through a page reader; a plain request got no answer.)

### Dirk

- [Terms](https://www.dirk.nl/algemene-voorwaarden), "Intellectuele eigendomsrechten": nearly word for word Jumbo's
  clause, including the ban on tools and on "spideren, scrapen, doorzoeken".
- Dirk names database rights, with its branch data as the example.
- [`robots.txt`](https://www.dirk.nl/robots.txt): `User-agent: *`, `Allow: /`. The gateway the Connector uses
  (`web-gateway.dirk.nl`) is a different host; its `robots.txt` was not requested.

### Vomar

- [`robots.txt`](https://www.vomar.nl/robots.txt): `User-agent: *`, `Allow: /`.
- The home page links a [privacy statement](https://www.vomar.nl/privacyverklaring) but no terms of use or disclaimer,
  and none appears in the [sitemap](https://www.vomar.nl/sitemap.xml). Terms shown only inside the app or after logging
  in were not checked. *Not found.*

## 2. Are the terms binding without an account?

The Connectors use no account and are never asked to accept anything.

- **A Store may limit use by contract, if there is a contract.** *Settled.* In Ryanair v PR Aviation the EU court held
  that for a database protected by neither copyright nor the database right, the Directive does not stop the owner "from
  laying down contractual limitations on its use by third parties, without prejudice to the applicable national law"
  ([C-30/14](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:62014CJ0030), par. 45). For a *protected*
  database the opposite holds: a term that stops a lawful user from taking insubstantial parts is void
  ([Directive 96/9/EC](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:31996L0009), art. 8(1) and 15;
  Databankenwet art. 3).
- **A link in the footer did not make a contract.** *Arguable for the Stores, with strong support.* After that ruling the
  court of appeal in The Hague rejected Ryanair's claim: the data were free for everyone and protected by no right, so a
  reasonable person would not think the scraper meant to accept terms by visiting the site. Knowing the terms, and even
  being sent them by letter, did not change that. More is needed, for example data released only after an explicit
  agreement ([ECLI:NL:GHDHA:2018:61](https://uitspraken.rechtspraak.nl/details?id=ECLI:NL:GHDHA:2018:61), par. 79-81;
  it applied Irish law and said Dutch law gives the same result, par. 96-97). The Supreme Court let it stand without
  giving reasons ([ECLI:NL:HR:2019:1445](https://uitspraken.rechtspraak.nl/details?id=ECLI:NL:HR:2019:1445)). An older
  ruling on estate agents' sites says much the same: an owner cannot give itself rights it does not otherwise have by
  putting terms on its website
  ([ECLI:NL:GHARN:2006:AY0089](https://uitspraken.rechtspraak.nl/details?id=ECLI:NL:GHARN:2006:AY0089), par. 4.12).
  - Limits: the reasoning rests partly on the data being unprotected. The Advocate General
    read it as a ruling on this situation, not a general rejection of such terms
    ([ECLI:NL:PHR:2019:718](https://uitspraken.rechtspraak.nl/details?id=ECLI:NL:PHR:2019:718), par. 2.19).
- **Someone with an account is in a weaker position.** *Arguable.* A household that orders from AH or Jumbo may have
  accepted their terms when it signed up. The sign-up pages were not checked.
- **A clear objection can matter even without a contract.** *Arguable.* The Supreme Court held in a spam case that using
  another's computer system against their known will is unlawful unless justified
  ([ECLI:NL:HR:2004:AN8483](https://uitspraken.rechtspraak.nl/details?id=ECLI:NL:HR:2004:AN8483), par. 3.16), and a
  lower court applied that to a site whose vacancy listings were harvested to send advertising
  ([ECLI:NL:RBSGR:2004:AQ7019](https://uitspraken.rechtspraak.nl/details?id=ECLI:NL:RBSGR:2004:AQ7019)). Against that,
  the Arnhem court of appeal found nightly copying of estate agents' sites lawful: large-scale automated reading is not
  unlawful in itself, unless it is needlessly burdensome or harmful, and not following `robots.txt` was not unlawful on
  its own either (ECLI:NL:GHARN:2006:AY0089, par. 4.1, 4.11).
  A letter or a block from a Store would therefore weaken the position of whoever carried on.

## 3. The database right

Dutch text: [Databankenwet](https://wetten.overheid.nl/BWBR0010591) (version of 21 November 2025, read through the
government's open-data repository).

### Does a Store's catalogue qualify?

*Arguable; the Dutch rulings found lean towards no.*

- Protection needs a substantial investment in obtaining, checking or presenting the contents (art. 1(1)(a)). *Settled.*
- Effort spent *creating* the data does not count
  ([C-203/02, British Horseracing](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:62002CJ0203), par. 30-42).
  The Dutch Supreme Court follows this
  ([ECLI:NL:HR:2018:856](https://uitspraken.rechtspraak.nl/details?id=ECLI:NL:HR:2018:856), par. 3.4.5-3.4.6).
  *Settled.* A Store sets its own prices and assigns its own product ids, so for those the argument is direct.
- Dutch courts refused protection to:
  - Ryanair's flight data, for lack of a shown substantial investment (as reported in
    [ECLI:NL:HR:2014:88](https://uitspraken.rechtspraak.nl/details?id=ECLI:NL:HR:2014:88), par. 3.2.3);
  - estate agents' own listings: the data were gathered for the main business, and everyone has a website anyway
    (ECLI:NL:GHARN:2006:AY0089, par. 4.4);
  - a webshop in food supplements: what a shop invests in order to sell is not what the law protects
    ([ECLI:NL:RBARN:2009:BI0225](https://uitspraken.rechtspraak.nl/details?id=ECLI:NL:RBARN:2009:BI0225), par. 4.23-4.24);
  - a webshop's table of which parts fit which tractors
    ([ECLI:NL:GHARL:2025:2565](https://uitspraken.rechtspraak.nl/details?id=ECLI:NL:GHARL:2025:2565), par. 4.9-4.12).
    The shop had not proved its investment; the court said storing and arranging such data *could* count if proved.
- What a supermarket could put against this: it obtains part of the product data (names, sizes, ingredients, photos)
  from suppliers and checks it over time. Collecting and checking existing data does count (British Horseracing, par.
  34-36). A car-advertisement site did qualify, on the investment in presenting the data (the German ruling below).
- No ruling on a supermarket's catalogue: *not found*.

### If it does qualify, what is forbidden?

- Taking or republishing the whole or a substantial part; and repeatedly and systematically taking insubstantial parts if
  that conflicts with normal use of the database or unreasonably harms its owner (art. 2(1)). *Settled.*
- That the data are freely visible online does not matter (British Horseracing, par. 67). Just consulting them is allowed
  (par. 54-55). *Settled.*
- **There is no private-use exception.** The one for private purposes covers only a *non-electronic* database (art.
  5(1)(a); Directive art. 9(a)). The copyright exception for private copying also leaves out electronic collections
  ([Auteurswet](https://wetten.overheid.nl/BWBR0001886) art. 16c(8)). *Settled.* "It is only for my own household" is
  therefore a fact that limits harm, not a defence in itself.
- **Harm to the investment is required.** Extraction can be prohibited where it is "a risk to the possibility of redeeming
  that investment through the normal operation of the database"
  ([C-762/19, CV-Online Latvia](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:62019CJ0762), par. 46-47). The
  court also weighs access to information, and notes that aggregators contribute to "the transparency of offers and
  prices" (par. 41-42). *Settled as a test.* A supermarket earns from groceries, not from its price list, which suggests
  little harm; how a court would see it is *arguable*.
- A public search service over someone else's protected database is forbidden when it offers the public much the same
  search ([C-202/12, Innoweb](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:62012CJ0202), par. 54).
  *Settled.* It concerned a service anyone can use. An installation for one household is not that; one open to the world
  comes closer.

### The exception for text and data mining

*Arguable.* Since 2021, extraction for text and data mining is allowed for anyone with lawful access, unless the owner
has expressly reserved the right "op passende wijze", such as by machine-readable means (Databankenwet art. 4a(b)).

- The Amsterdam court applied it to a commercial press-monitoring service: the publishers had not shown a machine-readable
  reservation, because their `robots.txt` named only certain AI bots
  ([ECLI:NL:RBAMS:2024:6563](https://uitspraken.rechtspraak.nl/details?id=ECLI:NL:RBAMS:2024:6563), par. 4.29-4.33, 4.43).
  An appeal is reported pending ([CMS tracker](https://cms.law/en/nld/publication/artificial-intelligence-and-copyright-case-tracker/the-netherlands-dpg-media-b.v.-mediahuis-nederland-b.v.-mediahuis-nrc-b.v.-v-knowledge-exchange-b.v.-trading-as-howards-home-30-october-2024), secondary).
- For Jumbo and Dirk the open `robots.txt` helps and the terms hurt: recital 18 of
  [Directive 2019/790](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32019L0790) counts "terms and conditions
  of a website" among machine-readable means.
- It covers extraction only, for as long as mining needs it. It does **not** cover publishing the data. Whether comparing
  prices is "mining" at all is undecided.

## 4. The three acts

### Publishing the code

*Arguable, with good support that it is allowed.*

- The code copies nothing of the Stores. The functionality of a program and the format of its data files are not protected
  by copyright ([C-406/10, SAS Institute](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:62010CJ0406), par. 39).
  *Settled.*
- The closest ruling is German. A company sold software with which users searched several car sites at once, against those
  sites' terms. Germany's highest civil court held
  ([I ZR 159/10, Automobil-Onlinebörse](https://lexetius.com/2011,4335)) that:
  - the seller does not itself extract anything (par. 25-27);
  - it is not liable as a helper when the users infringe nothing (par. 31);
  - the use by separate users may not be added up, unless they knowingly act together (headnote a, par. 55-56);
  - distributing the software is not unfair competition merely because users skip the site and its advertisements
    (headnote c).
- It concerned the same EU Directive but does not bind a Dutch court. One important difference: there each user took a
  small part. Here one refresh takes the whole range of three Stores. If that infringes, the argument that the publisher
  helps nobody infringe falls away. No Dutch ruling on publishing such software was found.
- A contrast: selling a media player preloaded with links to films "published illegally" was itself an infringement,
  because the seller knew it ([C-527/15, Filmspeler](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:62015CJ0527),
  par. 50). The Stores' prices are published by the Stores themselves.
- **Circumvention is the clear line.** Distributing something designed mainly to get around effective technical protection
  is unlawful (Databankenwet art. 5a(2), Auteurswet art. 29a(3)). *Settled.* The German court likewise accepted automated
  reading of open data, but said overcoming a technical barrier against it can make it unfair
  ([I ZR 224/12](https://gesetze.co/urteile/I_ZR_224-12), headnote and par. 37), and the 2025 tractor-parts ruling names
  "het omzeilen van technische toegangsbeperkingen" as what could make copying free data unlawful (par. 4.13). Stopping at
  a block (ADR-0007) keeps the project on the right side of this.

#### How a Connector presents itself

| Connector | What it sends | Source |
| --- | --- | --- |
| Vomar | A User-Agent naming this app | `src/price-sources/vomar/vomar-connector.ts` |
| Dirk | A User-Agent naming this app, plus the `Origin` and `Referer` of dirk.nl | `src/price-sources/dirk/dirk-connector.ts` |
| Jumbo | A User-Agent naming this app, plus the website's client-name headers | `src/price-sources/jumbo/jumbo-connector.ts`, ADR-0006 |
| AH | The User-Agent, client name and client id of AH's own iPhone app | `src/price-sources/ah/ah-connector.ts` |

- Computer trespass (computervredebreuk) is intruding on a computer system intentionally and unlawfully, "in ieder geval"
  by breaking security, a technical intervention, a false key or "het aannemen van een valse hoedanigheid", a false
  identity ([Wetboek van Strafrecht](https://wetten.overheid.nl/BWBR0001854) art. 138ab(1)). Presenting a program as
  another company's app is the closest the Connectors come to those words.
- *Arguable; no ruling on scraping or on an app's client headers was found.* In a case about abuse of an AH website the
  court asked whether the suspects had reached *shielded* data, and acquitted on this charge although a false key had been
  used: the site was open without logging in
  ([ECLI:NL:RBNHO:2022:5561](https://uitspraken.rechtspraak.nl/details?id=ECLI:NL:RBNHO:2022:5561)). AH's prices are
  public and the token is given to anyone who asks, which points the same way.
- A User-Agent that names the app takes the argument away altogether for that header. It also lets a Store see, contact
  or block the app. Whether AH's API would still answer is unknown and was not tried.

### A household fetching for itself

*Arguable. The rulings lean towards lawful; the size of the weekly refresh is the weak point.*

- For: no account or accepted terms; Dutch rulings refusing protection to a seller's own data; no plausible loss of
  income for the Store; low load (one request at a time, at least 1 s apart); AH's own exception for personal use.
- Against: the refresh asks for every product of AH, Dirk and Vomar each week, which is the whole database if it is one;
  Jumbo's and Dirk's explicit ban; no private-use exception.
- A Price check of the List's Items is much the lighter act: a small part, and only what the household buys.
- Each household acts for itself, and separate households' use is not added up (the German ruling). Thousands of
  installations fetching at the same hour would be a different matter in practice, and possibly in law: the Arnhem court
  relied on the load being negligible.

### Publishing a data file

**With prices.** *Arguable, and the act most likely to draw an objection.*

- If a Store has a database right, publishing its catalogue is exactly the "hergebruiken" it can forbid. Neither the
  mining exception nor the argument that each household acts alone helps: there is one publisher, the maintainer.
- Terms: Jumbo and Dirk forbid any publication, AH any beyond personal use. Section 2 says when that binds.
- If no right exists, copying is in principle free, even for a competitor (ECLI:NL:GHARL:2025:2565, par. 4.13).
- In practice Checkjebon has published prices of twelve chains on GitHub since 2022 (section 5).

**Only links between Stores' product ids.** *Arguable, with good support that it is allowed.*

- Ids are data the Store created, so they weigh little or nothing as its investment (British Horseracing, par. 80).
- The link itself, "these two Listings are the same Product", is not in any Store's data. The household made it.
- The tractor-parts ruling is close: which part fits which brand was copied from a rival's site, and that was allowed.
- What would weaken it:
  - adding names, prices, sizes, descriptions or photos;
  - building the file centrally from fetched catalogues instead of from Matches people confirmed. Copying through a
    person's own reading can still be extraction if a substantial part ends up in the new database
    ([C-304/07, Directmedia](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:62007CJ0304), par. 60);
  - listing every product of a Store, including those with no link.
- A file of links can only name a product by its id. Showing what it is would come from each installation's own Catalogue.

### What an objection would cost

- **GitHub.** Its [takedown process](https://docs.github.com/en/site-policy/content-removal-policies/dmca-takedown-policy)
  is meant only for copyright complaints, so a claim about a database right or terms of use does not fit it. A complaint
  about particular files gives the owner about one working day to change them before the repo is disabled; forks are not
  disabled automatically.
- **A Dutch case.** The losing side in an intellectual property case can be ordered to pay the other's legal costs under a
  special scale. Awarded in the cases above: €18,176 (ECLI:NL:RBAMS:2024:6563) and €6,122 plus court fee
  (ECLI:NL:GHARL:2025:2565). Both times the party *claiming* the right paid.
- **The likeliest outcome on the evidence** is neither, but a block or a changed API.

## 5. What happened to comparable projects

State on 2026-12-20, from the GitHub API and the repos' own pages.

| Project | What it publishes | State |
| --- | --- | --- |
| [supermarkt/checkjebon](https://github.com/supermarkt/checkjebon) | Prices of twelve chains, AH, Jumbo, Dirk and Vomar included, as one 10 MB JSON file, offered for reuse under "Open data" (the twelve its README lists; some are reported missing from the file) | Up since November 2022, 262 stars, last data commit 12 December 2026 |
| [bartmachielsen/SupermarktConnector](https://github.com/bartmachielsen/SupermarktConnector) | Code only: AH and Jumbo mobile APIs | Up since 2017, 154 stars. Broken at times by blocked requests ([#8](https://github.com/bartmachielsen/SupermarktConnector/issues/8)) and changed APIs ([#4](https://github.com/bartmachielsen/SupermarktConnector/issues/4)) |
| [gwillem/appie-go](https://github.com/gwillem/appie-go) | Code only: AH mobile API | Up since January 2026, 97 stars, active. In June 2026 AH's protection blocked its login step for a user ([#26](https://github.com/gwillem/appie-go/issues/26)) |
| [rkalis/AppiePy](https://github.com/rkalis/AppiePy) | Code only: AH | Archived by its author: "Albert Heijn removed this internal API in June 2021" |
| [NickBouwhuis/Albert-Heijn-OpenAPI](https://github.com/NickBouwhuis/Albert-Heijn-OpenAPI) | A description of AH's app API | Up, last change March 2023. Its author gave a [public talk](https://program.mch2022.org/mch2022/talk/F88JGH/) on it in 2022 |
| [Zenodo 19220002](https://zenodo.org/records/19220002) | A dataset of historic prices, ingredients and nutrients of AH, Jumbo, Plus and Lidl | Up, dated 14 March 2026, under CC BY 4.0 |

- **Takedowns: none found.** A full copy of [GitHub's published notices](https://github.com/github/dmca) (as of 18
  December 2026, some 22,700 files) has no notice naming Albert Heijn, Ahold, Jumbo, Dirk, Vomar, Checkjebon or
  SupermarktConnector.
- **Letters or lawsuits: none found** in web searches or in the issue lists of the first three projects. Someone asked in
  two of them whether use is legal ([checkjebon #16](https://github.com/supermarkt/checkjebon/issues/16),
  [SupermarktConnector #28](https://github.com/bartmachielsen/SupermarktConnector/issues/28)); no maintainer answered.
- Limits: private letters, deleted repos and settlements would not show up this way. Silence is not permission.

## 6. The recorded Store answers

`test/recordings/` has been in this public repo since 8 December 2026. It is a separate question from the Connectors,
because here the project itself republishes Store content.

What is there:

- About 58 AH, 65 Jumbo, 119 Dirk and 3 Vomar products in the recorded answers, and 144 Listings in
  `catalogue-sample.json`, against ranges of thousands.
- In the AH files: 14 distinct product descriptions (marketing text) and some 300 addresses of product images. The AH
  parser reads neither. No images are stored.
- `ah-blocked-403.html`, a shortened copy of AH's block page. The token file holds no real token.

How it stands:

- **Database right:** a tiny part, taken once, and not something from which a catalogue could be rebuilt. *Arguable, but
  little to argue about* (British Horseracing, par. 70-73, 87-91).
- **Copyright:** names, prices, sizes and ids are facts. Descriptions may be protected if they are original enough; a Dutch
  court found a webshop's plain product texts and product photos not original (ECLI:NL:RBARN:2009:BI0225, par. 4.15-4.18).
  *Arguable.* Some of these texts are likely the manufacturers' rather than AH's.
- **In practice** the descriptions and the block page are the only part of this repo that a copyright complaint to GitHub
  could plausibly name. Replacing them with invented text costs the tests nothing that the parser reads.
- The git history keeps the old versions unless it is rewritten.
- An open source licence cannot grant rights in Store content, so the licence would have to leave the recordings out or say
  so.

## What this means for the three decisions

1. **Which Connectors ship, and how they identify themselves (#87).**
   - Nothing found requires leaving a Store out. By the terms alone, Vomar carries the least risk and Jumbo and Dirk the
     most.
   - The AH Connector's identity is the one thing here that comes near a criminal provision, and a User-Agent naming the
     app would remove most of that. ADR-0007's "one deliberate exception" does not match the code for AH, nor, strictly,
     for Dirk, which sends the site's `Origin` and `Referer`.
   - "Stop when blocked" is not only courtesy: it is what keeps the code clear of the circumvention rules.
   - Because the risk sits partly with each household, the README should say what Jumbo's and Dirk's terms say.
2. **A published data file (#89).** Links of ids only: low risk. Prices: the highest risk of anything considered here, and
   not needed, since every installation fetches its own.
3. **The recordings (#95).** Keep them small; replace the AH descriptions, image addresses and block page text with
   invented ones; decide whether the history matters.

## Not found or not checked

- AH's current terms and `robots.txt` (the site refused); any terms of use from Vomar.
- The `robots.txt` of `api.ah.nl` and `web-gateway.dirk.nl`: not requested, they are the Stores' API hosts.
- What AH and Jumbo make someone accept when creating an account.
- Any ruling, Dutch or EU, on a supermarket's price data, on scraping an app's API, or on a Dutch publisher of scraping
  software.
- Any statement by the four Stores about price comparison apps or open source clients.
- Whether the AH Connector's code was taken from appie-go, which it names as its reference and which is under AGPL-3.0.

## Note on the sources

EU texts were read through the EU Publications Office and Dutch laws and rulings through the government's open-data
services, because EUR-Lex and wetten.overheid.nl did not answer a plain request; the links above go to the pages meant for
people. The two German rulings were read on lexetius.com and gesetze.co, which are not official sites. Quotes are in the
original language where that is Dutch; the rest is paraphrase.
