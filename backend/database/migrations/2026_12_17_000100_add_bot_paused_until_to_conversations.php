<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Human-takeover for the WhatsApp AI chatbot. When the owner/agent sends a
 * manual reply we set bot_paused_until = now()+15min; the chatbot stays quiet
 * while this is in the future and resumes automatically afterwards.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('conversations', function (Blueprint $table) {
            if (! Schema::hasColumn('conversations', 'bot_paused_until')) {
                $table->timestamp('bot_paused_until')->nullable()->after('followup_stage');
            }
        });
    }

    public function down(): void
    {
        Schema::table('conversations', function (Blueprint $table) {
            if (Schema::hasColumn('conversations', 'bot_paused_until')) {
                $table->dropColumn('bot_paused_until');
            }
        });
    }
};
