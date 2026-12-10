-- Clean-up: drop the tables that older migrations created for features this gym app never had
-- (developer keys and webhooks, lead inboxes, campaigns, properties, appointments, tasks, payment links,
-- file storage, industry templates). Nothing in the API reads or writes them, and every one is empty.

DROP TABLE IF EXISTS
  api_keys,
  webhook_events,
  webhooks,
  lead_inbox_log,
  lead_inboxes,
  campaign_sends,
  campaigns,
  properties,
  sales,
  appointments,
  tasks,
  renewals,
  invites,
  payment_links,
  message_templates,
  devices,
  files,
  industry_templates,
  erased_businesses
CASCADE;
