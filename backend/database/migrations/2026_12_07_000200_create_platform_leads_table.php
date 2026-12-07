<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Platform-level marketing leads (eydia.ai's OWN leads) — distinct from the
 * tenant-scoped `leads` table. Every signup from the marketing pages (Home /
 * GBP / WhatsApp) lands here tagged with the page it came from, so a BDM can
 * call the prospect and track the outcome. NOT tenant-scoped.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('platform_leads', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();

            $table->string('name')->nullable();
            $table->string('phone', 32)->nullable();
            $table->string('email')->nullable();

            // Which marketing page the lead signed up from.
            $table->string('source', 16)->default('OTHER'); // HOME | GBP | WHATSAPP | OTHER
            // BDM pipeline stage.
            $table->string('status', 16)->default('NEW');    // NEW | CONTACTED | FOLLOW_UP | INTERESTED | CONVERTED | LOST

            // Link back to the account this signup created (if any).
            $table->unsignedBigInteger('tenant_id')->nullable();
            $table->unsignedBigInteger('user_id')->nullable();

            // BDM who owns / last touched this lead.
            $table->unsignedBigInteger('assigned_bdm_id')->nullable();

            $table->text('notes')->nullable();
            $table->timestamp('last_contacted_at')->nullable();
            $table->json('meta')->nullable();

            $table->timestamps();
            $table->softDeletes();

            $table->index('source');
            $table->index('status');
            $table->index('assigned_bdm_id');
            $table->index('created_at');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('platform_leads');
    }
};
