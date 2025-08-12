import { QueryTypes, Sequelize } from 'sequelize';
import { FormIndex, ComplianceRule, LegalRequirement, DisclosureRule } from '../../types';

export class PgFormIndexRepository {
  constructor(private sequelize: Sequelize) {}

  async upsert(item: FormIndex): Promise<void> {
    await this.sequelize.query(
      `INSERT INTO form_index (form_number, title, purpose, used_for, effective_date, changes, related_forms, full_content, keywords, document_id, created_at, updated_at, superseded_by)
       VALUES (:form_number, :title, :purpose, :used_for, :effective_date, :changes, :related_forms, :full_content, :keywords, :document_id, NOW(), NOW(), :superseded_by)
       ON CONFLICT (form_number) DO UPDATE SET
         title=EXCLUDED.title,
         purpose=EXCLUDED.purpose,
         used_for=EXCLUDED.used_for,
         effective_date=EXCLUDED.effective_date,
         changes=EXCLUDED.changes,
         related_forms=EXCLUDED.related_forms,
         full_content=EXCLUDED.full_content,
         keywords=EXCLUDED.keywords,
         document_id=EXCLUDED.document_id,
         updated_at=NOW(),
         superseded_by=EXCLUDED.superseded_by`,
      {
        replacements: {
          form_number: item.formNumber,
          title: item.title,
          purpose: item.purpose,
          used_for: JSON.stringify(item.usedFor ?? []),
          effective_date: item.effectiveDate ?? null,
          changes: JSON.stringify(item.changes ?? []),
          related_forms: JSON.stringify(item.relatedForms ?? []),
          full_content: item.fullContent ?? '',
          keywords: JSON.stringify(item.keywords ?? []),
          document_id: item.documentId ?? null,
          superseded_by: null,
        },
        type: QueryTypes.INSERT,
      }
    );
  }

  async bulkUpsert(items: FormIndex[]): Promise<void> {
    const t = await this.sequelize.transaction();
    try {
      for (const it of items) {
        await this.upsert(it);
      }
      await t.commit();
    } catch (e) {
      await t.rollback();
      throw e;
    }
  }

  async findAll(): Promise<FormIndex[]> {
    const rows = await this.sequelize.query<any>(`SELECT * FROM form_index ORDER BY form_number`, { type: QueryTypes.SELECT });
    return rows.map(r => this.mapRow(r));
  }

  async findById(id: string): Promise<FormIndex | null> {
    const rows = await this.sequelize.query<any>(`SELECT * FROM form_index WHERE form_number = :id`, { type: QueryTypes.SELECT, replacements: { id } });
    return rows[0] ? this.mapRow(rows[0]) : null;
  }

  async findByFormNumbers(formNumbers: string[]): Promise<FormIndex[]> {
    if (!formNumbers.length) return [];
    const rows = await this.sequelize.query<any>(
      `SELECT * FROM form_index WHERE form_number IN (:ids) ORDER BY form_number`,
      { type: QueryTypes.SELECT, replacements: { ids: formNumbers } }
    );
    return rows.map(r => this.mapRow(r));
  }

  async count(): Promise<number> {
    const [row]: any = await this.sequelize.query(`SELECT COUNT(1)::int as c FROM form_index`, { type: QueryTypes.SELECT });
    return row?.c ?? 0;
  }

  async searchFullText(q: string): Promise<FormIndex[]> {
    const rows = await this.sequelize.query<any>(
      `SELECT * FROM form_index WHERE search_vector @@ plainto_tsquery('english', :q) ORDER BY ts_rank(search_vector, plainto_tsquery('english', :q)) DESC LIMIT 100`,
      { type: QueryTypes.SELECT, replacements: { q } }
    );
    return rows.map(r => this.mapRow(r));
  }

  async search(query: { formNumber?: string; keywords?: string[]; purpose?: string; usedFor?: string[]; }): Promise<FormIndex[]> {
    // Map to a simple WHERE with ILIKE/JSONB containment; use search_vector when only text
    if ((!query.formNumber && !query.usedFor) && ((query.keywords && query.keywords.length) || query.purpose)) {
      const q = [ ...(query.keywords || []), ...(query.purpose ? [query.purpose] : []) ].join(' ');
      return this.searchFullText(q);
    }
    const where: string[] = [];
    const repl: any = {};
    if (query.formNumber) { where.push(`form_number ILIKE :formNumber`); repl.formNumber = `%${query.formNumber}%`; }
    if (query.purpose) { where.push(`purpose ILIKE :purpose`); repl.purpose = `%${query.purpose}%`; }
    if (query.keywords && query.keywords.length) {
      where.push(`keywords ?| :kw`);
      repl.kw = query.keywords;
    }
    if (query.usedFor && query.usedFor.length) {
      where.push(`used_for ?| :uf`);
      repl.uf = query.usedFor;
    }
    const sql = `SELECT * FROM form_index ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY form_number`;
    const rows = await this.sequelize.query<any>(sql, { type: QueryTypes.SELECT, replacements: repl });
    return rows.map(r => this.mapRow(r));
  }

  async findByKeywords(keywords: string[]): Promise<FormIndex[]> {
    if (!keywords.length) return [];
    return this.searchFullText(keywords.join(' '));
  }

  async findRelatedForms(formNumber: string): Promise<FormIndex[]> {
    const rows = await this.sequelize.query<any>(
      `SELECT * FROM form_index WHERE related_forms @> :arr ORDER BY form_number`,
      { type: QueryTypes.SELECT, replacements: { arr: JSON.stringify([formNumber]) } }
    );
    return rows.map(r => this.mapRow(r));
  }

  async truncate(): Promise<void> {
    await this.sequelize.query(`TRUNCATE TABLE form_index RESTART IDENTITY CASCADE`, { type: QueryTypes.RAW });
  }

  async bulkInsert(items: FormIndex[]): Promise<void> { await this.bulkUpsert(items); }

  private mapRow(r: any): FormIndex {
    return {
      formNumber: r.form_number,
      title: r.title,
      purpose: r.purpose,
      usedFor: Array.isArray(r.used_for) ? r.used_for : (r.used_for ? JSON.parse(r.used_for) : []),
      effectiveDate: r.effective_date ?? undefined,
      changes: Array.isArray(r.changes) ? r.changes : (r.changes ? JSON.parse(r.changes) : []),
      relatedForms: Array.isArray(r.related_forms) ? r.related_forms : (r.related_forms ? JSON.parse(r.related_forms) : []),
      fullContent: r.full_content ?? '',
      keywords: Array.isArray(r.keywords) ? r.keywords : (r.keywords ? JSON.parse(r.keywords) : []),
      documentId: r.document_id ?? undefined,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }
}

export class PgComplianceRulesRepository {
  constructor(private sequelize: Sequelize) {}
  // Align with SQLite repository API
  async create(item: ComplianceRule): Promise<ComplianceRule> {
    await this.upsert(item);
    return item;
  }
  async upsert(item: ComplianceRule): Promise<void> {
    await this.sequelize.query(
      `INSERT INTO compliance_rules (rule_id, regulation, scenario, requirements, deadlines, penalties, source, jurisdiction, priority, created_at, updated_at, effective_from, effective_to, superseded_by)
       VALUES (:rule_id, :regulation, :scenario, :requirements, :deadlines, :penalties, :source, :jurisdiction, :priority, NOW(), NOW(), :effective_from, :effective_to, :superseded_by)
       ON CONFLICT (rule_id) DO UPDATE SET
         regulation=EXCLUDED.regulation,
         scenario=EXCLUDED.scenario,
         requirements=EXCLUDED.requirements,
         deadlines=EXCLUDED.deadlines,
         penalties=EXCLUDED.penalties,
         source=EXCLUDED.source,
         jurisdiction=EXCLUDED.jurisdiction,
         priority=EXCLUDED.priority,
         updated_at=NOW(),
         effective_from=EXCLUDED.effective_from,
         effective_to=EXCLUDED.effective_to,
         superseded_by=EXCLUDED.superseded_by`,
      {
        replacements: {
          rule_id: item.ruleId,
          regulation: item.regulation,
          scenario: item.scenario,
          requirements: JSON.stringify(item.requirements ?? []),
          deadlines: JSON.stringify(item.deadlines ?? []),
          penalties: JSON.stringify(item.penalties ?? []),
          source: item.source,
          jurisdiction: item.jurisdiction,
          priority: item.priority,
          effective_from: null,
          effective_to: null,
          superseded_by: null,
        },
        type: QueryTypes.INSERT,
      }
    );
  }

  async findAll(): Promise<ComplianceRule[]> {
    const rows = await this.sequelize.query<any>(`SELECT * FROM compliance_rules ORDER BY priority ASC, regulation`, { type: QueryTypes.SELECT });
    return rows.map(this.mapRow);
  }

  async count(): Promise<number> {
    const [row]: any = await this.sequelize.query(`SELECT COUNT(1)::int as c FROM compliance_rules`, { type: QueryTypes.SELECT });
    return row?.c ?? 0;
  }

  async findByScenario(scenario: string): Promise<ComplianceRule[]> {
    const rows = await this.sequelize.query<any>(`SELECT * FROM compliance_rules WHERE scenario ILIKE :s ORDER BY priority ASC`, { type: QueryTypes.SELECT, replacements: { s: `%${scenario}%` } });
    return rows.map(this.mapRow);
  }

  async findByJurisdiction(jurisdiction: string): Promise<ComplianceRule[]> {
    const rows = await this.sequelize.query<any>(`SELECT * FROM compliance_rules WHERE jurisdiction = :j OR jurisdiction = 'both' ORDER BY priority ASC`, { type: QueryTypes.SELECT, replacements: { j: jurisdiction } });
    return rows.map(this.mapRow);
  }

  async findByRegulation(regulation: string): Promise<ComplianceRule[]> {
    const rows = await this.sequelize.query<any>(`SELECT * FROM compliance_rules WHERE regulation ILIKE :r ORDER BY priority ASC`, { type: QueryTypes.SELECT, replacements: { r: `%${regulation}%` } });
    return rows.map(this.mapRow);
  }

  async findCriticalRules(maxPriority = 1): Promise<ComplianceRule[]> {
    const rows = await this.sequelize.query<any>(`SELECT * FROM compliance_rules WHERE priority <= :p ORDER BY priority ASC`, { type: QueryTypes.SELECT, replacements: { p: maxPriority } });
    return rows.map(this.mapRow);
  }

  async truncate(): Promise<void> {
    await this.sequelize.query(`TRUNCATE TABLE compliance_rules RESTART IDENTITY CASCADE`, { type: QueryTypes.RAW });
  }

  async bulkInsert(items: ComplianceRule[]): Promise<void> {
    const t = await this.sequelize.transaction();
    try {
      for (const it of items) await this.upsert(it);
      await t.commit();
    } catch (e) { await t.rollback(); throw e; }
  }

  private mapRow(r: any): ComplianceRule {
    return {
      ruleId: r.rule_id,
      regulation: r.regulation,
      scenario: r.scenario,
      requirements: Array.isArray(r.requirements) ? r.requirements : (r.requirements ? JSON.parse(r.requirements) : []),
      deadlines: Array.isArray(r.deadlines) ? r.deadlines : (r.deadlines ? JSON.parse(r.deadlines) : []),
      penalties: Array.isArray(r.penalties) ? r.penalties : (r.penalties ? JSON.parse(r.penalties) : []),
      source: r.source,
      jurisdiction: r.jurisdiction,
      priority: r.priority,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }
}

export class PgLegalRequirementsRepository {
  constructor(private sequelize: Sequelize) {}
  async create(item: LegalRequirement): Promise<LegalRequirement> {
    await this.upsert(item);
    return item;
  }
  async upsert(item: LegalRequirement): Promise<void> {
    await this.sequelize.query(
      `INSERT INTO legal_requirements (requirement_id, category, obligation, applicable_scenarios, jurisdiction, penalties, compliance_steps, source, last_updated, created_at, updated_at, effective_from, effective_to, superseded_by)
       VALUES (:requirement_id, :category, :obligation, :applicable_scenarios, :jurisdiction, :penalties, :compliance_steps, :source, :last_updated, NOW(), NOW(), :effective_from, :effective_to, :superseded_by)
       ON CONFLICT (requirement_id) DO UPDATE SET
         category=EXCLUDED.category,
         obligation=EXCLUDED.obligation,
         applicable_scenarios=EXCLUDED.applicable_scenarios,
         jurisdiction=EXCLUDED.jurisdiction,
         penalties=EXCLUDED.penalties,
         compliance_steps=EXCLUDED.compliance_steps,
         source=EXCLUDED.source,
         last_updated=EXCLUDED.last_updated,
         updated_at=NOW(),
         effective_from=EXCLUDED.effective_from,
         effective_to=EXCLUDED.effective_to,
         superseded_by=EXCLUDED.superseded_by`,
      {
        replacements: {
          requirement_id: item.requirementId,
          category: item.category,
          obligation: item.obligation,
          applicable_scenarios: JSON.stringify(item.applicableScenarios ?? []),
          jurisdiction: item.jurisdiction,
          penalties: JSON.stringify(item.penalties ?? []),
          compliance_steps: JSON.stringify(item.complianceSteps ?? []),
          source: item.source,
          last_updated: item.lastUpdated ?? null,
          effective_from: null,
          effective_to: null,
          superseded_by: null,
        },
        type: QueryTypes.INSERT,
      }
    );
  }

  async findAll(): Promise<LegalRequirement[]> {
    const rows = await this.sequelize.query<any>(`SELECT * FROM legal_requirements ORDER BY category, requirement_id`, { type: QueryTypes.SELECT });
    return rows.map(this.mapRow);
  }

  async count(): Promise<number> {
    const [row]: any = await this.sequelize.query(`SELECT COUNT(1)::int as c FROM legal_requirements`, { type: QueryTypes.SELECT });
    return row?.c ?? 0;
  }

  async findByCategory(category: string): Promise<LegalRequirement[]> {
    const rows = await this.sequelize.query<any>(`SELECT * FROM legal_requirements WHERE category ILIKE :c ORDER BY requirement_id`, { type: QueryTypes.SELECT, replacements: { c: `%${category}%` } });
    return rows.map(this.mapRow);
  }

  async findByJurisdiction(jurisdiction: string): Promise<LegalRequirement[]> {
    const rows = await this.sequelize.query<any>(`SELECT * FROM legal_requirements WHERE jurisdiction = :j ORDER BY requirement_id`, { type: QueryTypes.SELECT, replacements: { j: jurisdiction } });
    return rows.map(this.mapRow);
  }

  async findByScenario(scenario: string): Promise<LegalRequirement[]> {
    const rows = await this.sequelize.query<any>(`SELECT * FROM legal_requirements WHERE EXISTS (SELECT 1 FROM jsonb_array_elements_text(applicable_scenarios) s WHERE s ILIKE :s)`, { type: QueryTypes.SELECT, replacements: { s: `%${scenario}%` } });
    return rows.map(this.mapRow);
  }

  async findWithPenalties(): Promise<LegalRequirement[]> {
    const rows = await this.sequelize.query<any>(`SELECT * FROM legal_requirements WHERE jsonb_array_length(COALESCE(penalties,'[]'::jsonb)) > 0`, { type: QueryTypes.SELECT });
    return rows.map(this.mapRow);
  }

  async findRecentlyUpdated(days = 30): Promise<LegalRequirement[]> {
    const rows = await this.sequelize.query<any>(`SELECT * FROM legal_requirements WHERE last_updated IS NOT NULL AND last_updated >= NOW()::date - INTERVAL ':d days'`, { type: QueryTypes.SELECT, replacements: { d: String(days) } });
    return rows.map(this.mapRow);
  }

  async search(query: { keyword?: string; category?: string; jurisdiction?: string; }): Promise<LegalRequirement[]> {
    const where: string[] = [];
    const repl: any = {};
    if (query.keyword) { where.push(`(obligation ILIKE :kw OR category ILIKE :kw)`); repl.kw = `%${query.keyword}%`; }
    if (query.category) { where.push(`category ILIKE :cat`); repl.cat = `%${query.category}%`; }
    if (query.jurisdiction) { where.push(`jurisdiction = :jur`); repl.jur = query.jurisdiction; }
    const sql = `SELECT * FROM legal_requirements ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY category, requirement_id`;
    const rows = await this.sequelize.query<any>(sql, { type: QueryTypes.SELECT, replacements: repl });
    return rows.map(this.mapRow);
  }

  async truncate(): Promise<void> { await this.sequelize.query(`TRUNCATE TABLE legal_requirements RESTART IDENTITY CASCADE`, { type: QueryTypes.RAW }); }

  async bulkInsert(items: LegalRequirement[]): Promise<void> { const t = await this.sequelize.transaction(); try { for (const it of items) await this.upsert(it); await t.commit(); } catch (e) { await t.rollback(); throw e; } }

  private mapRow = (r: any): LegalRequirement => ({
    requirementId: r.requirement_id,
    category: r.category,
    obligation: r.obligation,
    applicableScenarios: Array.isArray(r.applicable_scenarios) ? r.applicable_scenarios : (r.applicable_scenarios ? JSON.parse(r.applicable_scenarios) : []),
    jurisdiction: r.jurisdiction,
    penalties: Array.isArray(r.penalties) ? r.penalties : (r.penalties ? JSON.parse(r.penalties) : []),
    complianceSteps: Array.isArray(r.compliance_steps) ? r.compliance_steps : (r.compliance_steps ? JSON.parse(r.compliance_steps) : []),
    source: r.source,
    lastUpdated: r.last_updated ?? undefined,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  });
}

export class PgDisclosureRulesRepository {
  constructor(private sequelize: Sequelize) {}
  async create(item: DisclosureRule): Promise<DisclosureRule> {
    await this.upsert(item);
    return item;
  }
  async upsert(item: DisclosureRule): Promise<void> {
    await this.sequelize.query(
      `INSERT INTO disclosure_rules (rule_id, property_age_min, property_age_max, property_types, property_locations, property_features, required_disclosures, source, jurisdiction, created_at, updated_at)
       VALUES (:rule_id, :property_age_min, :property_age_max, :property_types, :property_locations, :property_features, :required_disclosures, :source, :jurisdiction, NOW(), NOW())
       ON CONFLICT (rule_id) DO UPDATE SET
         property_age_min=EXCLUDED.property_age_min,
         property_age_max=EXCLUDED.property_age_max,
         property_types=EXCLUDED.property_types,
         property_locations=EXCLUDED.property_locations,
         property_features=EXCLUDED.property_features,
         required_disclosures=EXCLUDED.required_disclosures,
         source=EXCLUDED.source,
         jurisdiction=EXCLUDED.jurisdiction,
         updated_at=NOW()`,
      {
        replacements: {
          rule_id: item.ruleId,
          property_age_min: item.propertyCharacteristic.age?.min ?? null,
          property_age_max: item.propertyCharacteristic.age?.max ?? null,
          property_types: JSON.stringify(item.propertyCharacteristic.type ?? []),
          property_locations: JSON.stringify(item.propertyCharacteristic.location ?? []),
          property_features: JSON.stringify(item.propertyCharacteristic.features ?? []),
          required_disclosures: JSON.stringify(item.requiredDisclosures ?? []),
          source: item.source,
          jurisdiction: item.jurisdiction,
        },
        type: QueryTypes.INSERT,
      }
    );
  }

  async findAll(): Promise<DisclosureRule[]> {
    const rows = await this.sequelize.query<any>(`SELECT * FROM disclosure_rules ORDER BY rule_id`, { type: QueryTypes.SELECT });
    return rows.map(this.mapRow);
  }

  async count(): Promise<number> {
    const [row]: any = await this.sequelize.query(`SELECT COUNT(1)::int as c FROM disclosure_rules`, { type: QueryTypes.SELECT });
    return row?.c ?? 0;
  }

  async findByPropertyAge(age: number): Promise<DisclosureRule[]> {
    const rows = await this.sequelize.query<any>(`SELECT * FROM disclosure_rules WHERE (property_age_min IS NULL OR property_age_min <= :age) AND (property_age_max IS NULL OR property_age_max >= :age)`, { type: QueryTypes.SELECT, replacements: { age } });
    return rows.map(this.mapRow);
  }

  async findByPropertyType(type: string): Promise<DisclosureRule[]> {
    const rows = await this.sequelize.query<any>(`SELECT * FROM disclosure_rules WHERE EXISTS (SELECT 1 FROM jsonb_array_elements_text(property_types) t WHERE t ILIKE :t)`, { type: QueryTypes.SELECT, replacements: { t: `%${type}%` } });
    return rows.map(this.mapRow);
  }

  async findByPropertyLocation(loc: string): Promise<DisclosureRule[]> {
    const rows = await this.sequelize.query<any>(`SELECT * FROM disclosure_rules WHERE EXISTS (SELECT 1 FROM jsonb_array_elements_text(property_locations) l WHERE l ILIKE :l)`, { type: QueryTypes.SELECT, replacements: { l: `%${loc}%` } });
    return rows.map(this.mapRow);
  }

  async findByPropertyFeatures(features: string[]): Promise<DisclosureRule[]> {
    if (!features.length) return [];
    const rows = await this.sequelize.query<any>(`SELECT * FROM disclosure_rules WHERE property_features ?| :f`, { type: QueryTypes.SELECT, replacements: { f: features } });
    return rows.map(this.mapRow);
  }

  async findByJurisdiction(j: string): Promise<DisclosureRule[]> {
    const rows = await this.sequelize.query<any>(`SELECT * FROM disclosure_rules WHERE jurisdiction = :j`, { type: QueryTypes.SELECT, replacements: { j } });
    return rows.map(this.mapRow);
  }

  async findLeadPaintRules(): Promise<DisclosureRule[]> {
    const rows = await this.sequelize.query<any>(`SELECT * FROM disclosure_rules WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(required_disclosures) r WHERE (r->>'formTitle') ILIKE '%lead%')`, { type: QueryTypes.SELECT });
    return rows.map(this.mapRow);
  }

  async truncate(): Promise<void> { await this.sequelize.query(`TRUNCATE TABLE disclosure_rules RESTART IDENTITY CASCADE`, { type: QueryTypes.RAW }); }
  async bulkInsert(items: DisclosureRule[]): Promise<void> { const t = await this.sequelize.transaction(); try { for (const it of items) await this.upsert(it); await t.commit(); } catch (e) { await t.rollback(); throw e; } }

  private mapRow = (r: any): DisclosureRule => ({
    ruleId: r.rule_id,
    propertyCharacteristic: {
      age: (r.property_age_min != null || r.property_age_max != null) ? { min: r.property_age_min ?? undefined, max: r.property_age_max ?? undefined } : undefined,
      type: Array.isArray(r.property_types) ? r.property_types : (r.property_types ? JSON.parse(r.property_types) : undefined),
      location: Array.isArray(r.property_locations) ? r.property_locations : (r.property_locations ? JSON.parse(r.property_locations) : undefined),
      features: Array.isArray(r.property_features) ? r.property_features : (r.property_features ? JSON.parse(r.property_features) : undefined),
    },
    requiredDisclosures: Array.isArray(r.required_disclosures) ? r.required_disclosures : (r.required_disclosures ? JSON.parse(r.required_disclosures) : []),
    source: r.source,
    jurisdiction: r.jurisdiction,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  });
}
