-- Prix des commandes en dollars (version 1.13.0)
--
-- A executer une fois dans Supabase > SQL Editor AVANT d'installer la version 1.13.0 sur les PC
-- et avant la mise a jour du site web. Le script peut etre relance sans risque : il n'efface rien.
--
-- quote_usd_rate : francs pour 1 $ quand les prix ont ete donnes en dollars. Vide = prix donnes en francs.
-- Les prix eux-memes restent enregistres en francs.

alter table public.purchase_orders add column if not exists quote_usd_rate numeric(14, 4) check (quote_usd_rate > 0);

-- Recharge le cache de l'API pour que la nouvelle colonne soit visible tout de suite.
notify pgrst, 'reload schema';
