USE cuboid_gym;

ALTER TABLE gyms
  ADD COLUMN standard_monthly_price DECIMAL(10, 2) NOT NULL DEFAULT 0 AFTER subscription_status,
  ADD COLUMN trial_ends_at DATETIME(3) NULL AFTER standard_monthly_price,
  ADD COLUMN subscription_period_end DATETIME(3) NULL AFTER trial_ends_at;

UPDATE gyms
SET trial_ends_at = DATE_ADD(created_at, INTERVAL 7 DAY)
WHERE subscription_status = 'trialing' AND trial_ends_at IS NULL;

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
