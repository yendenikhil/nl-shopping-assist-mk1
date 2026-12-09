# NL Shopping Assist

A household grocery assistant for the Netherlands: it keeps a running shopping list, compares prices across supermarket chains, and splits the list into one list per store for each shopping run.

## List

**List**:
The household's single running shopping list; Items stay on it until bought.
_Avoid_: Basket, cart

**Item**:
One entry on the List: a chosen Product (with an optional fallback Product) or a Store brand item, plus a quantity.
_Avoid_: Entry, line

**Store brand item**:
An Item for a chain's own-label product; it is tied to that Store and never compared.
_Avoid_: Private label item, house brand

**Watch**:
A marker that an Item's Product should trigger Offer alerts; set by hand or implied by buying it regularly.
_Avoid_: Favourite, subscription

## Catalogue

**Store**:
A supermarket chain in scope (AH, Jumbo, Lidl, Dirk, Vomar).
_Avoid_: Shop, retailer, supermarket

**Home branch**:
The one physical branch of a Store whose prices apply to this household.
_Avoid_: Location, outlet

**Product**:
One exact variant of a branded good (brand, type, attributes, pack size) that may be sold by several Stores.
_Avoid_: Article, SKU

**Listing**:
A Product as one Store sells it, with that Store's current price.
_Avoid_: Offer (that means something else), store product

**Match**:
The link asserting that Listings at different Stores are the same Product.
_Avoid_: Mapping, equivalence

**Pack size**:
The amount of a Product in one purchasable unit, e.g. 250 g or 6 × 1.5 L.
_Avoid_: Size, volume

**Unit price**:
A Listing's price normalised per kg, per L, or per piece, so Listings with different Pack sizes can be compared.
_Avoid_: Kilo price, base price

## Prices

**Offer**:
A temporary price reduction on a Listing, such as a straight discount, "1+1 gratis", or "2e halve prijs".
_Avoid_: Deal, promotion, bonus, aanbieding

**Effective price**:
What the household would actually pay for an Item's quantity at a Store, with any Offer applied.
_Avoid_: Net price, final price

**Price history**:
The recorded series of a Listing's prices over time.

**Usual price**:
What one item of a Listing normally costs, judged from its recent Price history; Validation marks an option On Offer when it costs clearly less.
_Avoid_: Normal price, average price

**On Offer**:
The status Validation gives an option whose Effective price for the Item's quantity is clearly below its Usual price (at least 5%), whether or not an Offer is known; otherwise the option is at the Usual price. An Offer alone does not make it On Offer.
_Avoid_: Deal, on sale

## Shopping

**Trip**:
One validated shopping run: the List at a moment in time, with each Item assigned to a Store.
_Avoid_: Run, order

**Validation**:
Reviewing each Item's best option before a Trip, accepting or rejecting it.
_Avoid_: Checkout, confirmation

**Store list**:
The part of a Trip to be bought at one Store, ticked off in the shop.
_Avoid_: Sub-list, shop list

**Suggestion**:
A proposal during Validation to buy an Item another way that saves money: an Upsize suggestion or a Multi-buy suggestion. Accepted for one Trip only, or rejected for good.
_Avoid_: Using it for autocomplete results (those are Candidates)

**Upsize suggestion**:
A Suggestion to take a larger Pack size of the same good because its Unit price is meaningfully lower.
_Avoid_: Bulk suggestion, Bigger pack

**Multi-buy suggestion**:
A Suggestion to take a larger quantity of an Item because a multi-buy Offer (e.g. "1+1 gratis", "2e halve prijs") then makes each cheaper.
_Avoid_: Bulk suggestion

**Candidate**:
A Product autocomplete offers while the shopper types to add an Item, shown with its price at each Store.
_Avoid_: Suggestion (that means a Validation proposal)

## Data

**Connector**:
The component that fetches Listings and Offers from one Store.
_Avoid_: Scraper, adapter, integration

**Baseline catalogue**:
The daily multi-Store dataset (Checkjebon) providing Listings and prices for all Stores, without Offers.
_Avoid_: Base data, dump
