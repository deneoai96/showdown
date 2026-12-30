-- Owner-only, read-only status. No value from the gate is returned.
select exists(select 1 from showdown_backstage.gate where singleton) as gate_provisioned,
       exists(select 1 from showdown_backstage.desk where id = 1) as first_owner_load_completed;
