# Databricks notebook source
# MAGIC %md
# MAGIC # Broker commission reconciliation
# MAGIC Reconcile one synthetic settlement batch. Run in a development catalog with
# MAGIC a dedicated `broker_commission_demo` schema and permission to create Delta tables.
# MAGIC Each run replaces only the selected demo batch in each output table.

# COMMAND ----------

from commissions import BATCH, SAMPLE, batch_filter, broker_totals, classify, replace_batch, sample_batch, settlement_plan

batch = BATCH
predicate = batch_filter(batch)
spark.sql("CREATE SCHEMA IF NOT EXISTS broker_commission_demo")

# COMMAND ----------

# MAGIC %md
# MAGIC ## Bronze · retain every source line
# MAGIC Input order supplies the stable line number for exact duplicate tie breaks.

# COMMAND ----------

replace_batch(sample_batch(spark, batch), "bronze", batch)
bronze = spark.table("broker_commission_demo.bronze").where(predicate)
display(bronze.orderBy("source_line"))

# COMMAND ----------

# MAGIC %md
# MAGIC ## Silver · separate payable events and exceptions
# MAGIC Conflicting versions of one key stay out of the settlement. Reviewers see
# MAGIC both variants and can trace each one to its original line.

# COMMAND ----------

def inspect_batch(frame):
    # The demo controls all ten source lines. Keep larger workloads distributed.
    return settlement_plan((row.asDict() for row in frame.toLocalIterator()), batch, len(SAMPLE))


checked = classify(bronze)
plan = inspect_batch(checked)
print({key: value for key, value in plan.items() if key != "decisions"})
replace_batch(checked.where("outcome = 'accepted'"), "silver", batch)
replace_batch(checked.where("outcome <> 'accepted'"), "exceptions", batch)
silver = spark.table("broker_commission_demo.silver").where(predicate)
exceptions = spark.table("broker_commission_demo.exceptions").where(predicate)
if inspect_batch(silver.unionByName(exceptions)) != plan:
    raise RuntimeError("Stored line decisions differ from the input plan. Stop before writing gold.")
assert bronze.count() == silver.count() + exceptions.count() == 10
assert silver.select("transaction_id").distinct().count() == silver.count() == 3
display(exceptions.orderBy("source_line"))

# COMMAND ----------

# MAGIC %md
# MAGIC ## Gold · reconcile net cents before publishing the batch
# MAGIC BR01 has an issue and a return. BR02 has a half-cent rounding case.

# COMMAND ----------

totals = broker_totals(silver)
expected = {"BR01": 10000, "BR02": 1001}
assert plan["broker_net_cents"] == expected and plan["net_cents"] == 11001
assert {r.broker_id: r.net_commission_cents for r in totals.collect()} == expected
replace_batch(totals, "gold", batch)
gold = spark.table("broker_commission_demo.gold").where(predicate)
assert gold.count() == 2
assert {r.broker_id: r.net_commission_cents for r in gold.collect()} == expected
display(gold.orderBy("broker_id"))
