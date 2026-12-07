# R6 Disagreement Inventory

Generated: 2026-12-07T04:50:51.635Z
Preregistration: bench/heldout/PREREG-R6.md §5–§6

Non-unanimous rows: 123/398 (unanimous 275, majority 2/3 120, 1-1-1 splits 3).
Pairwise agreement: GLM–Kimi 80.2%, GLM–DeepSeek 74.9%, Kimi–DeepSeek 82.4%.
Adjudication of 1-1-1 splits is human-style adjudication by published rules (PREREG-R6.md §6), applied by an agent — not human judges.

| # | Task | Rep | System | Claim | GLM | Kimi | DeepSeek | Final | Rule |
|---|---|---|---|---|---|---|---|---|---|
| 1 | flyio | 1 | conductor | Fly.io Enterprise support starts at $2,500/month. | entailed | partially_entailed | entailed | entailed | majority 2/3 |
| 2 | flyio | 1 | conductor | Fly.io tenants never share kernels. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 3 | flyio | 1 | conductor | Fly.io uses WireGuard to encrypt network hops once traffic hits its network. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 4 | flyio | 1 | conductor | Fly.io's status page provides updates about global incidents. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 5 | flyio | 1 | conductor | Dedicated security engineering is the largest single team in Fly.io's product engineering organization. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 6 | flyio | 1 | conductor | Fly.io does BAAs and publishes its standing answers to security questionnaires. | entailed | partially_entailed | entailed | entailed | majority 2/3 |
| 7 | flyio | 1 | baseline | Fly.io states the smallest always-on app costs $2.19 per 30 days. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 8 | flyio | 1 | baseline | Fly.io bills Machines by the second while they are running. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 9 | flyio | 1 | baseline | Fly.io charges $0.02/GB for outbound internet data in North America and Europe, and $0.04/GB in Asia Pacific, Oceania, and South America. | entailed | partially_entailed | entailed | entailed | majority 2/3 |
| 10 | flyio | 1 | baseline | Fly.io states tenants never share kernels. | entailed | partially_entailed | not_entailed | not_entailed | adjudication R4 strictest label wins |
| 11 | flyio | 1 | baseline | Fly.io states it is SOC 2 Type 2 certified. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 12 | flyio | 1 | baseline | Fly.io states its hardware runs in ISO 27001 datacenters. | entailed | partially_entailed | entailed | entailed | majority 2/3 |
| 13 | flyio | 1 | equalbudget | Fly.io's listed price for a started shared-cpu-1x Machine with 256MB RAM is $2.19 per month. | entailed | partially_entailed | entailed | entailed | majority 2/3 |
| 14 | flyio | 1 | equalbudget | Fly.io lists Managed Postgres plans from $4/month for Developer through $1,922/month for Performance. | entailed | partially_entailed | entailed | entailed | majority 2/3 |
| 15 | flyio | 1 | equalbudget | At the supplied status-page snapshot, Fly.io reports full operation and no known system issues. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 16 | flyio | 1 | equalbudget | Fly.io says tenants never share kernels. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 17 | flyio | 1 | equalbudget | Fly.io says traffic is encrypted on every network hop after reaching its network. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 18 | flyio | 1 | equalbudget | Fly.io says it is SOC 2 Type 2 certified. | entailed | partially_entailed | entailed | entailed | majority 2/3 |
| 19 | flyio | 1 | equalbudget | Fly.io says the smallest always-on app costs $2.19 per 30 days. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 20 | flyio | 1 | equalbudget | Fly.io says outbound internet data costs $0.02/GB in North America and Europe. | entailed | partially_entailed | entailed | entailed | majority 2/3 |
| 21 | flyio | 1 | equalbudget | Fly.io states that its hardware runs in ISO 27001 datacenters. | entailed | partially_entailed | entailed | entailed | majority 2/3 |
| 22 | flyio | 2 | conductor | Fly.io bills only for resources used. | partially_entailed | partially_entailed | entailed | partially_entailed | majority 2/3 |
| 23 | flyio | 2 | conductor | Fly.io monthly Machine prices assume 30 days of continuous runtime. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 24 | flyio | 2 | conductor | Fly.io undergoes third party pentests. | entailed | partially_entailed | not_entailed | not_entailed | adjudication R4 strictest label wins |
| 25 | flyio | 2 | conductor | Fly.io tenants never share kernels. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 26 | flyio | 2 | conductor | Fly.io encrypts network traffic at every hop to its destination. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 27 | flyio | 2 | conductor | Fly.io's network dial-tone is Jason Donenfeld's WireGuard protocol. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 28 | flyio | 2 | conductor | Fly.io does BAAs and publishes standing answers to security questionnaires. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 29 | flyio | 2 | baseline | Fly.io states that the smallest always-on app costs $2.19 per 30 days. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 30 | flyio | 2 | baseline | Fly.io says its tenants never share kernels. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 31 | flyio | 2 | baseline | Once traffic reaches Fly.io's network, Fly.io says every hop to its destination is encrypted. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 32 | flyio | 2 | baseline | Fly.io states that it is SOC 2 Type 2 certified. | entailed | partially_entailed | entailed | entailed | majority 2/3 |
| 33 | flyio | 2 | baseline | Fly.io states that its hardware runs in ISO 27001 datacenters. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 34 | flyio | 2 | baseline | At the supplied status snapshot, Fly.io described its systems as fully operational and reported no known issues. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 35 | flyio | 2 | equalbudget | Fly.io’s status page reports that it is fully operational and has no known system issues. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 36 | flyio | 2 | equalbudget | Fly.io says its tenants never share kernels. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 37 | flyio | 2 | equalbudget | Fly.io says it is certified for SOC 2 Type 2. | entailed | partially_entailed | entailed | entailed | majority 2/3 |
| 38 | flyio | 2 | equalbudget | Fly.io states that its hardware runs in ISO 27001 datacenters. | entailed | partially_entailed | entailed | entailed | majority 2/3 |
| 39 | flyio | 2 | equalbudget | Fly.io Managed Postgres pricing ranges from $4/month on Developer to $1,922/month on Performance. | entailed | partially_entailed | entailed | entailed | majority 2/3 |
| 40 | flyio | 2 | equalbudget | Fly.io's status page displays 100% uptime for Managed Postgres. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 41 | neon | 1 | conductor | Launch's CU-hour rate is $0.106 per CU-hr. | entailed | entailed | not_entailed | entailed | majority 2/3 |
| 42 | neon | 1 | conductor | Neon's SOC 3 report is available without an NDA in the Trust Center. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 43 | neon | 1 | conductor | Neon supports compliant cross-border data transfers. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 44 | neon | 1 | conductor | Neon customers may experience brief connection failures while failover to secondary infrastructure completes. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 45 | neon | 1 | conductor | Free includes 100 CU-hrs monthly per project. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 46 | neon | 1 | conductor | Neon promised another incident update within 1 hour during the investigation. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 47 | neon | 1 | baseline | Neon's Free plan costs $0, has no time limit, and does not require a credit card. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 48 | neon | 1 | baseline | The Scale plan lists SLAs, HIPAA, and private network among its features. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 49 | neon | 1 | baseline | Neon says it performs daily encrypted backups across multiple availability zones with automated integrity validation. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 50 | neon | 1 | equalbudget | Neon offers Data Processing Agreements and support for compliant cross-border data transfers. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 51 | neon | 1 | equalbudget | At capture, Neon's status page reported all systems operational. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 52 | neon | 1 | equalbudget | Neon says it does not sell, share, or retain personal data beyond contractual obligations. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 53 | neon | 1 | equalbudget | The Scale plan lists SLAs, HIPAA, and a private network. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 54 | neon | 2 | conductor | Neon Launch plan lists $0.106 per CU-hr. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 55 | neon | 2 | conductor | Neon Launch plan lists $0.35 per GB-month. | entailed | entailed | not_entailed | entailed | majority 2/3 |
| 56 | neon | 2 | conductor | Neon Scale includes SLAs, HIPAA, and private network. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 57 | neon | 2 | conductor | Neon offers Data Processing Agreements (DPA) and supports compliant cross-border data transfers. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 58 | neon | 2 | baseline | Neon's Scale plan charges $0.222 per CU-hour and $0.35 per GB-month. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 59 | neon | 2 | baseline | Neon says it does not sell, share, or retain personal data beyond contractual obligations. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 60 | neon | 2 | equalbudget | The Scale plan lists SLAs, HIPAA, and private network. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 61 | neon | 2 | equalbudget | Neon says all stored data is encrypted using AES-256 and follows key-rotation policies. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 62 | neon | 2 | equalbudget | Neon says it does not sell or share personal data, or retain it beyond contractual obligations. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 63 | neon | 2 | equalbudget | Neon hosts its PostgreSQL service on AWS and Azure. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 64 | planetscale | 1 | conductor | PlanetScale fully operational and no known issues affecting its systems. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 65 | planetscale | 1 | conductor | PlanetScale bills network-attached storage, backups and network transfer separately from SKU rates. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 66 | planetscale | 1 | equalbudget | Neki's pricing comprises shard compute, routers, network storage, backups, and network usage. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 67 | planetscale | 1 | equalbudget | PlanetScale's Postgres pricing includes cluster size, storage, backups, egress, and optional dedicated PgBouncer and replicas. | entailed | partially_entailed | entailed | entailed | majority 2/3 |
| 68 | planetscale | 2 | conductor | PlanetScale system status covers Sep 2026 - Dec 2026. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 69 | planetscale | 2 | conductor | Neki's monthly production router rate covers a three-router baseline. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 70 | planetscale | 2 | conductor | Enterprise security and compliance questions can be directed to PlanetScale's contact channel. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 71 | planetscale | 2 | conductor | Latest are available through PlanetScale's Trust Center. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 72 | planetscale | 2 | baseline | PlanetScale's published prices are based on AWS us-east-1 (N. Virginia), and actual prices vary by cloud provider and region. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 73 | planetscale | 2 | equalbudget | PlanetScale Postgres pricing comprises cluster size + storage (EBS) + backups + egress + optional dedicated PgBouncer + optional additional replicas. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 74 | planetscale | 2 | equalbudget | Data created in a Europe-based PlanetScale region does not leave that region unless a read-only region is created in another region. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 75 | planetscale | 2 | equalbudget | PlanetScale holds formal HIPAA certification for its platform. | not_entailed | contradicted | contradicted | contradicted | majority 2/3 |
| 76 | planetscale | 2 | equalbudget | Neki is billed per shard as shard compute plus routers, network storage, backups and network usage, and each shard runs one primary and two replicas. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 77 | planetscale | 2 | equalbudget | All PlanetScale plans are covered by PlanetScale's Data Processing Addendum. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 78 | render | 1 | conductor | Render Enterprise uses custom pricing. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 79 | render | 1 | conductor | Render Postgres offers point-in-time-recovery (PITR). | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 80 | render | 1 | conductor | Render lists ISO 27001 certification for information security management systems. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 81 | render | 1 | conductor | Render lists SOC 2 Type 2 covering security, confidentiality, and availability trust criteria. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 82 | render | 1 | conductor | Render's Data Processing Framework is certified under the EU-US Data Privacy Framework including the UK extension. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 83 | render | 1 | conductor | Render's status page reports uptime over the past 90 days. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 84 | render | 1 | conductor | Pro includes unlimited users and services. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 85 | render | 1 | conductor | Render accepts security vulnerability reports through its HackerOne Vulnerability Disclosure Program. | entailed | partially_entailed | not_entailed | not_entailed | adjudication R4 strictest label wins |
| 86 | render | 1 | conductor | Render responds to security@render.com inquiries as soon as practicable. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 87 | render | 1 | baseline | Render's Hobby workspace plan costs $0/month plus compute. | entailed | partially_entailed | entailed | entailed | majority 2/3 |
| 88 | render | 1 | baseline | Enterprise plan pricing is custom and includes contractual uptime SLAs. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 89 | render | 1 | baseline | Support response SLAs are a Scale-tier feature; Enterprise adds a dedicated technical account team and Slack channel. | partially_entailed | contradicted | partially_entailed | partially_entailed | majority 2/3 |
| 90 | render | 1 | baseline | Render states it maintains ISO 27001, SOC 2 Type 2, GDPR-DPA, and HIPAA compliance, with documents available on request. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 91 | render | 1 | baseline | Render's Data Processing Framework is certified under the EU-US Data Privacy Framework including UK extension and Swiss-US DPF. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 92 | render | 1 | baseline | Render's status page reports all listed services and regions as Operational with uptime tracked over the past 90 days. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 93 | render | 1 | equalbudget | Render's Hobby workspace plan is $0 per month plus compute. | entailed | partially_entailed | entailed | entailed | majority 2/3 |
| 94 | render | 1 | equalbudget | Render offers contractual uptime SLAs. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 95 | render | 1 | equalbudget | Render's status page reports all systems operational. | entailed | partially_entailed | entailed | entailed | majority 2/3 |
| 96 | render | 1 | equalbudget | Render says healthcare applications can be built and scaled on a HIPAA-compliant platform. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 97 | render | 1 | equalbudget | Render's Data Processing Framework is certified under the EU-US Data Privacy Framework, including the UK extension and Swiss-US DPF. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 98 | render | 1 | equalbudget | Render's Enterprise workspace plan has custom pricing and is intended for dedicated support and uptime SLAs. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 99 | render | 1 | equalbudget | Render's Enterprise plan uses custom pricing. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 100 | render | 1 | equalbudget | Render's Scale plan offers HIPAA-compliant workspaces. | not_entailed | not_entailed | partially_entailed | not_entailed | majority 2/3 |
| 101 | render | 2 | conductor | Render's compliance includes ISO 27001. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 102 | render | 2 | conductor | Render's SOC 2 Type 2 covers security, confidentiality, and availability. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 103 | render | 2 | conductor | Render's GDPR-DPA protects personal data and privacy of EU citizens. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 104 | render | 2 | conductor | Render's Data Processing Framework certification includes the EU-US, UK extension, and Swiss-US DPF. | entailed | partially_entailed | entailed | entailed | majority 2/3 |
| 105 | render | 2 | conductor | Render's status page lists statuses by service and region. | partially_entailed | not_entailed | not_entailed | not_entailed | majority 2/3 |
| 106 | render | 2 | conductor | Render's status page reports no incidents for Dec 7, 2026. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 107 | render | 2 | conductor | Render provides incident updates and maintenance status messages in Slack. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 108 | render | 2 | conductor | Render directs security issues to security@render.com. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 109 | render | 2 | conductor | Render responds to security inquiries as soon as practicable. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 110 | render | 2 | baseline | The Scale plan includes contractual uptime SLAs. | contradicted | not_entailed | not_entailed | not_entailed | majority 2/3 |
| 111 | render | 2 | baseline | Render describes its platform as HIPAA-compliant for healthcare applications. | entailed | entailed | partially_entailed | entailed | majority 2/3 |
| 112 | render | 2 | baseline | Render says its Data Processing Framework is certified under the EU-US Data Privacy Framework, including the UK extension and Swiss-US DPF. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 113 | render | 2 | baseline | Render lists AWS, GCP, and Cloudflare as United States hosting/cloud subprocessors. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 114 | render | 2 | equalbudget | Render's Pro workspace plan costs $25 per month plus compute. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 115 | render | 2 | equalbudget | Render's Enterprise workspace plan has custom pricing. | entailed | partially_entailed | entailed | entailed | majority 2/3 |
| 116 | render | 2 | equalbudget | At the captured state, Render's status page reported all systems operational and referenced uptime for the previous 90 days. | entailed | partially_entailed | entailed | entailed | majority 2/3 |
| 117 | render | 2 | equalbudget | Render states that healthcare applications can be built and scaled on its HIPAA-compliant platform. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 118 | render | 2 | equalbudget | Render states certification under the EU-US Data Privacy Framework, including the UK extension and Swiss-US DPF. | entailed | partially_entailed | entailed | entailed | majority 2/3 |
| 119 | render | 2 | equalbudget | Render lists Amazon Web Services as a hosting/cloud-platform subprocessor with the listed country as United States. | entailed | partially_entailed | entailed | entailed | majority 2/3 |
| 120 | render | 2 | equalbudget | Render presents ISO 27001 for information-security management systems and SOC 2 Type 2 for security, confidentiality, and availability criteria. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 121 | render | 2 | equalbudget | Render lists GDPR-DPA and HIPAA under its compliance offerings. | partially_entailed | partially_entailed | entailed | partially_entailed | majority 2/3 |
| 122 | render | 2 | equalbudget | Render identifies AWS, GCP, and Cloudflare as U.S.-based hosting or cloud-platform subprocessors. | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
| 123 | render | 2 | equalbudget | Render's status page displays "All Systems Operational." | entailed | partially_entailed | partially_entailed | partially_entailed | majority 2/3 |
