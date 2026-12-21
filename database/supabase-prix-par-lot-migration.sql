-- Prix recus par piece ou par lot (version 1.6.1)
--
-- A executer une fois dans Supabase > SQL Editor AVANT d'installer la version 1.6.1 sur les PC
-- et avant la mise a jour du site web. Le script peut etre relance sans risque : il n'efface rien.
-- Il faut que supabase-prix-commandes-migration.sql ait deja ete execute.
--
-- quoted_lot_price : prix tel qu'il a ete donne par le fournisseur
-- quoted_lot_size  : nombre d'unites couvertes par ce prix (1 = la piece, 12 = un lot de 12...)
-- Vides quand le prix a ete donne pour l'unite commandee. quoted_price reste le prix ramene a l'unite commandee.

alter table public.purchase_order_items add column if not exists quoted_lot_price numeric(14, 2) check (quoted_lot_price >= 0);
alter table public.purchase_order_items add column if not exists quoted_lot_size integer check (quoted_lot_size >= 1);

-- Recharge le cache de l'API pour que les nouvelles colonnes soient visibles tout de suite.
notify pgrst, 'reload schema';
