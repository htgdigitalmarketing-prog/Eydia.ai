<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Widen contacts.tag_list from 255 to 500 chars. Tag validation allows up to 500
 * characters, so saving long tag lists on an existing database errored at the DB
 * layer. This brings the column in line with the validation.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('contacts', function (Blueprint $table) {
            $table->string('tag_list', 500)->nullable()->change();
        });
    }

    public function down(): void
    {
        Schema::table('contacts', function (Blueprint $table) {
            $table->string('tag_list', 255)->nullable()->change();
        });
    }
};
