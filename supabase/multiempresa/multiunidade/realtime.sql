DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname='supabase_realtime') THEN CREATE PUBLICATION supabase_realtime; END IF; END $$;
ALTER PUBLICATION supabase_realtime ADD TABLE public.achievement_posts, public.sale_comment_recipients;
