-- naive: new listeners default to the node-side certificate search
-- (cert_source 'auto'). Existing rows keep their stored source.
ALTER TABLE "naive_instances" ALTER COLUMN "cert_source" SET DEFAULT 'auto';
