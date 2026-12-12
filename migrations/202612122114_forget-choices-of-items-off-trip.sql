-- Forget the Trip choices of Items that left their Trip. Taking an Item off a Trip used to delete
-- only its trip_items row, so an accepted suggestion or a rejected option stayed behind; if the Item
-- was validated onto the Trip again it came back with it, and taking the suggestion again failed.
-- The code now deletes them with the Item (leaveTrip); this clears the ones left from before.

DELETE FROM trip_accepted_suggestions
WHERE NOT EXISTS (
  SELECT 1 FROM trip_items t WHERE t.trip_id = trip_accepted_suggestions.trip_id AND t.item_id = trip_accepted_suggestions.item_id
);

DELETE FROM trip_rejected_options
WHERE NOT EXISTS (
  SELECT 1 FROM trip_items t WHERE t.trip_id = trip_rejected_options.trip_id AND t.item_id = trip_rejected_options.item_id
);
