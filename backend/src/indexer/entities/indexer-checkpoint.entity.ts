import { Column, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/**
 * Persisted indexer checkpoint.
 *
 * Stores the last committed position (network + contract + ledger cursor) so a
 * restarted worker can resume from the saved position instead of reprocessing
 * the ledger from the beginning.
 */
@Entity('indexer_checkpoints')
@Index(['network', 'contractId'], { unique: true })
export class IndexerCheckpoint {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 64 })
  network: string;

  @Column({ type: 'varchar', length: 128, name: 'contract_id' })
  contractId: string;

  /** Last committed ledger sequence / cursor position. */
  @Column({ type: 'bigint', name: 'last_ledger', default: 0 })
  lastLedger: string;

  /** Optional opaque cursor (e.g. paging token) for resuming paginated reads. */
  @Column({ type: 'varchar', length: 255, name: 'cursor', nullable: true })
  cursor: string | null;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
