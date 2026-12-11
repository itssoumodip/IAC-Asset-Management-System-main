-- What the requester needs from one requested item (for example: 16 GB RAM, for video editing).
-- Optional; existing request lines keep NULL.
ALTER TABLE asset_request_items
  ADD COLUMN specification text CHECK (specification IS NULL OR length(specification) <= 500);
