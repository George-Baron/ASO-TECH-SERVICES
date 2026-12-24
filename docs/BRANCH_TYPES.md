# Branch types: Warehouse and Shop

Rule: the warehouse owns put-away. Every other branch is a shop floor.

- **Warehouse branch:** Receiving Bay, Issuing Bay, Dispatch, storage zones and bins, put-away rules and put-away tasks. Nothing changed for it.
- **Shop branch:** one Shop Floor (plus Issuing Bay and Dispatch for deliveries). Goods arrive straight on the Shop Floor and are sellable at once: purchase receipts, transfers from the warehouse, customer returns, stock released from quality hold, finished goods, recall releases. No put-away list, no put-away tasks, and put-away is refused with a message. Adding storage zones or a receiving bay to a shop is refused.

## Setting it
- Settings, "Branch type (this branch)": Shop or Warehouse (administrator only).
- New branch form has a Branch type choice. A new shop gets no Receiving Bay and no zones; a new warehouse gets the full layout and can copy zones.
- **Existing branches are Shop until you set them.** Set your warehouse branch to Warehouse first, otherwise its put-away screens disappear.
- Stock already sitting in an old shop's Receiving Bay shows as "Old stock left in the Receiving Bay" with one button, Move all to Shop Floor.

## Not covered
- The warehouse server (Render, WMS flags) is not branch-type aware. Turn the WMS flags on only for the warehouse branch.
- Nothing is deleted: a shop's old zones and bins stay in its list, they are just unused.
- Tested in the browser with test data only. `index.html` changed on purpose, so `docs/WMS_INDEX_BASELINE.sha256` was updated.
