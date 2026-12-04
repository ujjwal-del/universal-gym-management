USE cuboid_gym;

ALTER TABLE gyms
  ADD COLUMN contact_phone VARCHAR(32) NOT NULL DEFAULT '' AFTER slug,
  ADD COLUMN contact_email VARCHAR(254) NOT NULL DEFAULT '' AFTER contact_phone,
  ADD COLUMN address VARCHAR(500) NOT NULL DEFAULT '' AFTER contact_email,
  ADD COLUMN timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata' AFTER address;

UPDATE gyms
SET subscription_plan = CASE
  WHEN subscription_plan IN ('pro', 'enterprise') THEN 'biometric'
  WHEN subscription_plan IN ('starter', 'growth') THEN 'standard'
  ELSE subscription_plan
END
WHERE subscription_plan IN ('starter', 'growth', 'pro', 'enterprise');

ALTER TABLE gyms
  ALTER COLUMN subscription_plan SET DEFAULT 'standard';

CREATE TABLE IF NOT EXISTS gym_devices (
  id CHAR(36) NOT NULL,
  gym_id CHAR(36) NOT NULL,
  name VARCHAR(100) NOT NULL,
  device_type ENUM('face', 'fingerprint', 'face_fingerprint') NOT NULL,
  manufacturer VARCHAR(100) NOT NULL DEFAULT '',
  model VARCHAR(100) NOT NULL DEFAULT '',
  host VARCHAR(253) NOT NULL,
  port SMALLINT UNSIGNED NOT NULL,
  protocol ENUM('http', 'https', 'tcp') NOT NULL DEFAULT 'https',
  username VARCHAR(254) NOT NULL DEFAULT '',
  secret_ciphertext TEXT NULL,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY gym_devices_gym_idx (gym_id),
  CONSTRAINT gym_devices_gym_fk
    FOREIGN KEY (gym_id) REFERENCES gyms (id) ON DELETE CASCADE
) ENGINE=InnoDB;
