-- meet.egovm.ru is dead (XMPP <host-unknown>): new default is meet.mamba.group.
-- Non-destructive: change the column default and move rows still on the old default.
ALTER TABLE "olcrtc_settings" ALTER COLUMN "default_jitsi_instance" SET DEFAULT 'meet.mamba.group';

UPDATE "olcrtc_settings"
SET "default_jitsi_instance" = 'meet.mamba.group'
WHERE "default_jitsi_instance" = 'meet.egovm.ru';
