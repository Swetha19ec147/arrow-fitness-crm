-- A device may resend an exit punch too. Keeping its id stops the resend from opening a new visit.
ALTER TABLE attendance ADD COLUMN exit_device_event_id text;
CREATE UNIQUE INDEX attendance_device_exit_event ON attendance (device_id, exit_device_event_id) WHERE exit_device_event_id IS NOT NULL;
