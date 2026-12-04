USE cuboid_gym;

ALTER TABLE gyms
  ALTER COLUMN standard_monthly_price SET DEFAULT 300;

UPDATE gyms
SET standard_monthly_price = 300
WHERE standard_monthly_price = 0;
