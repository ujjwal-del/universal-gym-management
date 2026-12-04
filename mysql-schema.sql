-- MySQL 8.0.16+. IDs are supplied as UUID strings by the application.
-- Store password hashes only; never store user passwords in plain text.

CREATE DATABASE IF NOT EXISTS cuboid_gym
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE cuboid_gym;

CREATE TABLE IF NOT EXISTS users (
  id CHAR(36) NOT NULL,
  email VARCHAR(254) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  email_verified_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY users_email_unique (email)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS gyms (
  id CHAR(36) NOT NULL,
  name VARCHAR(100) NOT NULL,
  slug VARCHAR(60) NOT NULL,
  contact_phone VARCHAR(32) NOT NULL DEFAULT '',
  contact_email VARCHAR(254) NOT NULL DEFAULT '',
  address VARCHAR(500) NOT NULL DEFAULT '',
  timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
  subscription_plan VARCHAR(32) NOT NULL DEFAULT 'standard',
  subscription_status VARCHAR(32) NOT NULL DEFAULT 'trialing',
  standard_monthly_price DECIMAL(10, 2) NOT NULL DEFAULT 300,
  trial_ends_at DATETIME(3) NULL,
  subscription_period_end DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY gyms_slug_unique (slug)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS gym_subscription_invoices (
  id CHAR(36) NOT NULL,
  gym_id CHAR(36) NOT NULL,
  plan VARCHAR(32) NOT NULL,
  amount DECIMAL(10, 2) NOT NULL,
  currency CHAR(3) NOT NULL DEFAULT 'INR',
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  status ENUM('awaiting_payment', 'payment_submitted', 'paid', 'rejected') NOT NULL DEFAULT 'awaiting_payment',
  payment_reference VARCHAR(120) NOT NULL DEFAULT '',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  paid_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  KEY gym_subscription_invoices_gym_created_idx (gym_id, created_at),
  KEY gym_subscription_invoices_status_idx (status, created_at),
  CONSTRAINT gym_subscription_invoices_gym_fk
    FOREIGN KEY (gym_id) REFERENCES gyms (id) ON DELETE CASCADE
) ENGINE=InnoDB;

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

CREATE TABLE IF NOT EXISTS platform_admins (
  user_id CHAR(36) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (user_id),
  CONSTRAINT platform_admins_user_fk
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS gym_memberships (
  user_id CHAR(36) NOT NULL,
  gym_id CHAR(36) NOT NULL,
  role ENUM('owner', 'admin', 'staff') NOT NULL DEFAULT 'owner',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (user_id, gym_id),
  KEY gym_memberships_gym_idx (gym_id),
  CONSTRAINT gym_memberships_user_fk
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT gym_memberships_gym_fk
    FOREIGN KEY (gym_id) REFERENCES gyms (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS gym_counters (
  gym_id CHAR(36) NOT NULL,
  member_sequence BIGINT UNSIGNED NOT NULL DEFAULT 0,
  request_sequence BIGINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (gym_id),
  CONSTRAINT gym_counters_gym_fk
    FOREIGN KEY (gym_id) REFERENCES gyms (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS members (
  gym_id CHAR(36) NOT NULL,
  id VARCHAR(32) NOT NULL,
  name VARCHAR(160) NOT NULL,
  phone CHAR(10) NOT NULL,
  email VARCHAR(254) NOT NULL DEFAULT '',
  gender VARCHAR(16) NOT NULL DEFAULT '',
  plan VARCHAR(32) NOT NULL,
  joining_date DATE NOT NULL DEFAULT (CURRENT_DATE),
  expiry_date DATE NULL,
  plan_fee DECIMAL(12, 2) NOT NULL DEFAULT 0,
  fee_received DECIMAL(12, 2) NOT NULL DEFAULT 0,
  payment_method VARCHAR(64) NOT NULL DEFAULT '',
  payment_status VARCHAR(32) NOT NULL DEFAULT 'Pending',
  payment_date DATE NULL,
  transaction_id VARCHAR(160) NOT NULL DEFAULT '',
  payment_completed BOOLEAN NOT NULL DEFAULT FALSE,
  status VARCHAR(32) NOT NULL DEFAULT 'Active',
  photo MEDIUMTEXT NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (gym_id, id),
  UNIQUE KEY members_gym_phone_unique (gym_id, phone),
  KEY members_gym_expiry_idx (gym_id, expiry_date),
  CONSTRAINT members_gym_fk
    FOREIGN KEY (gym_id) REFERENCES gyms (id) ON DELETE CASCADE,
  CONSTRAINT members_plan_check
    CHECK (plan IN ('Monthly', 'Quarterly', 'Half Year', 'Yearly')),
  CONSTRAINT members_plan_fee_check CHECK (plan_fee >= 0),
  CONSTRAINT members_fee_received_check CHECK (fee_received >= 0)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS registration_requests (
  gym_id CHAR(36) NOT NULL,
  request_id VARCHAR(32) NOT NULL,
  name VARCHAR(160) NOT NULL,
  phone CHAR(10) NOT NULL,
  plan VARCHAR(32) NOT NULL,
  joining_date DATE NOT NULL DEFAULT (CURRENT_DATE),
  photo MEDIUMTEXT NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'Pending',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  reviewed_at DATETIME(3) NULL,
  pending_phone CHAR(10)
    GENERATED ALWAYS AS (
      CASE WHEN LOWER(status) = 'pending' THEN phone ELSE NULL END
    ) STORED,
  PRIMARY KEY (gym_id, request_id),
  UNIQUE KEY registration_requests_pending_phone_unique (gym_id, pending_phone),
  KEY registration_requests_gym_status_idx (gym_id, status),
  CONSTRAINT registration_requests_gym_fk
    FOREIGN KEY (gym_id) REFERENCES gyms (id) ON DELETE CASCADE,
  CONSTRAINT registration_requests_plan_check
    CHECK (plan IN ('Monthly', 'Quarterly', 'Half Year', 'Yearly'))
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS user_sessions (
  id CHAR(36) NOT NULL,
  access_token_hash BINARY(32) NOT NULL,
  refresh_token_hash BINARY(32) NOT NULL,
  user_id CHAR(36) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  refresh_expires_at DATETIME(3) NOT NULL,
  revoked_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY user_sessions_access_token_unique (access_token_hash),
  UNIQUE KEY user_sessions_refresh_token_unique (refresh_token_hash),
  KEY user_sessions_user_expiry_idx (user_id, expires_at),
  CONSTRAINT user_sessions_user_fk
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB;

DROP PROCEDURE IF EXISTS next_gym_member_id;
DROP PROCEDURE IF EXISTS next_gym_request_id;

DELIMITER $$

CREATE PROCEDURE next_gym_member_id(
  IN p_gym_id CHAR(36),
  OUT p_member_id VARCHAR(32)
)
BEGIN
  DECLARE next_value BIGINT UNSIGNED;

  INSERT INTO gym_counters (gym_id, member_sequence, request_sequence)
  VALUES (p_gym_id, LAST_INSERT_ID(1), 0)
  ON DUPLICATE KEY UPDATE
    member_sequence = LAST_INSERT_ID(member_sequence + 1);

  SET next_value = LAST_INSERT_ID();
  SET p_member_id = CONCAT(
    'GYM-',
    LPAD(CAST(next_value AS CHAR), GREATEST(5, CHAR_LENGTH(CAST(next_value AS CHAR))), '0')
  );
END$$

CREATE PROCEDURE next_gym_request_id(
  IN p_gym_id CHAR(36),
  OUT p_request_id VARCHAR(32)
)
BEGIN
  DECLARE next_value BIGINT UNSIGNED;

  INSERT INTO gym_counters (gym_id, member_sequence, request_sequence)
  VALUES (p_gym_id, 0, LAST_INSERT_ID(1))
  ON DUPLICATE KEY UPDATE
    request_sequence = LAST_INSERT_ID(request_sequence + 1);

  SET next_value = LAST_INSERT_ID();
  SET p_request_id = CONCAT(
    'REQ-',
    LPAD(CAST(next_value AS CHAR), GREATEST(5, CHAR_LENGTH(CAST(next_value AS CHAR))), '0')
  );
END$$

DELIMITER ;
