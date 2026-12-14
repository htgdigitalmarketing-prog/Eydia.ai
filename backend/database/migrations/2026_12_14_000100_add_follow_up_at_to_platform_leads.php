<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * A BDM can schedule the NEXT follow-up date & time for a platform lead (e.g.
 * "call back Friday 4pm"). Powers the follow-up picker on the BDM lead desk.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('platform_leads', function (Blueprint $table) {
            $table->timestamp('follow_up_at')->nullable()->after('last_contacted_at');
            $table->index('follow_up_at');
        });
    }

    public function down(): void
    {
        Schema::table('platform_leads', function (Blueprint $table) {
            $table->dropIndex(['follow_up_at']);
            $table->dropColumn('follow_up_at');
        });
    }
};
